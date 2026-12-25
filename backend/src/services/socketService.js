import { Server as SocketIOServer } from 'socket.io';
import { verifyAuthToken } from '../middleware/auth.js';
import {
  createAndEmitTextMessage,
  getConversationForParticipant,
  markConversationMessagesRead,
} from './chatService.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseCookieHeader(header = '') {
  const cookies = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

/**
 * Simple in-memory sliding-window Socket.IO message rate limiter per user.
 * Limits spam to max 15 messages per 10 seconds per authenticated user.
 */
function createSocketRateLimiter({ max = 15, windowMs = 10_000 } = {}) {
  const buckets = new Map();
  return function allow(userId) {
    const now = Date.now();
    const history = (buckets.get(userId) || []).filter((ts) => now - ts < windowMs);
    if (history.length >= max) {
      buckets.set(userId, history);
      return false;
    }
    history.push(now);
    buckets.set(userId, history);
    return true;
  };
}

export function attachSocketServer({ httpServer, getDb, config }) {
  const allowedOrigins = config.frontendOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
      methods: ['GET', 'POST'],
    },
    maxHttpBufferSize: 64 * 1024,
  });

  const allowMessage = createSocketRateLimiter({ max: 15, windowMs: 10_000 });
  const allowedDomain = config.allowedEmailDomain.toLowerCase();

  // Track active socket count per user so multi-tab sessions report accurate online/offline state
  const onlineCounts = new Map();

  // Authenticate every WebSocket connection via HttpOnly JWT cookie + fresh PostgreSQL check
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers.cookie || '');
      const token = cookies[config.cookieName];
      if (!token) {
        return next(new Error('UNAUTHORIZED'));
      }

      let payload;
      try {
        payload = verifyAuthToken(token, config);
      } catch {
        return next(new Error('INVALID_SESSION'));
      }

      const db = getDb();
      const result = await db.query(
        `SELECT u.id, u.full_name, u.email, u.role, u.department, u.admission_year,
                u.email_verified, u.account_status,
                sv.verification_status
           FROM users u
           LEFT JOIN student_verifications sv ON sv.user_id = u.id
          WHERE u.id = $1`,
        [payload.sub]
      );

      const user = result.rows[0];
      if (!user || !user.email_verified || user.account_status !== 'ACTIVE') {
        return next(new Error('ACCOUNT_INACTIVE'));
      }

      if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) {
        const domain = String(user.email || '').toLowerCase().split('@')[1];
        if (domain !== allowedDomain || user.verification_status !== 'APPROVED') {
          return next(new Error('VERIFICATION_REQUIRED'));
        }
      }

      socket.data.user = user;
      return next();
    } catch {
      return next(new Error('AUTH_ERROR'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    socket.join(`user:${user.id}`);

    // Mark user online and broadcast presence update when transitioning 0 -> 1
    const prevCount = onlineCounts.get(user.id) || 0;
    onlineCounts.set(user.id, prevCount + 1);
    if (prevCount === 0) {
      io.emit('presence:update', { userId: user.id, online: true });
    }

    // Query online status for a set of user IDs (e.g. conversation counterparts)
    socket.on('get_online_status', (userIds, ack) => {
      if (!Array.isArray(userIds)) return ack?.({});
      const map = {};
      for (const uid of userIds.slice(0, 100)) {
        if (typeof uid === 'string') {
          map[uid] = (onlineCounts.get(uid) || 0) > 0;
        }
      }
      return ack?.(map);
    });

    async function handleJoin(conversationId, ack) {
      try {
        if (!UUID_REGEX.test(String(conversationId || ''))) {
          return ack?.({ ok: false, error: 'Invalid conversation ID.' });
        }
        const conv = await getConversationForParticipant(getDb(), conversationId, user.id);
        if (!conv || conv.forbidden) {
          return ack?.({ ok: false, error: 'Access denied to this conversation.' });
        }
        socket.join(`conv:${conversationId}`);
        return ack?.({ ok: true });
      } catch {
        return ack?.({ ok: false, error: 'Unable to join conversation.' });
      }
    }

    function handleLeave(conversationId) {
      if (UUID_REGEX.test(String(conversationId || ''))) {
        socket.leave(`conv:${conversationId}`);
      }
    }

    async function handleSend(payload, ack) {
      try {
        if (!allowMessage(user.id)) {
          return ack?.({
            ok: false,
            code: 'RATE_LIMITED',
            error: 'Sending messages too quickly. Please wait a moment.',
          });
        }

        const conversationId = String(payload?.conversationId || '');
        if (!UUID_REGEX.test(conversationId)) {
          return ack?.({ ok: false, error: 'Invalid conversation ID.' });
        }

        const rawContent = payload?.content ?? payload?.messageText;
        const { message } = await createAndEmitTextMessage({
          db: getDb(),
          io,
          conversationId,
          sender: user,
          rawContent,
        });

        return ack?.({ ok: true, message });
      } catch (err) {
        return ack?.({
          ok: false,
          code: err.code || 'SEND_FAILED',
          error: err.message || 'Unable to send message.',
        });
      }
    }

    async function handleRead(conversationId, ack) {
      try {
        if (!UUID_REGEX.test(String(conversationId || ''))) {
          return ack?.({ ok: false, error: 'Invalid conversation ID.' });
        }
        const result = await markConversationMessagesRead({
          db: getDb(),
          io,
          conversationId,
          userId: user.id,
        });
        return ack?.({ ok: true, ...result });
      } catch (err) {
        return ack?.({ ok: false, error: err.message || 'Unable to mark messages read.' });
      }
    }

    async function handleTyping(conversationId, isTyping) {
      if (!UUID_REGEX.test(String(conversationId || ''))) return;
      const conv = await getConversationForParticipant(getDb(), conversationId, user.id).catch(() => null);
      if (!conv || conv.forbidden) return;
      const payload = { conversationId, userId: user.id, isTyping };
      socket.to(`conv:${conversationId}`).emit('typing:update', payload);
      socket.to(`conv:${conversationId}`).emit(isTyping ? 'typing' : 'stop_typing', payload);
    }

    // Requested primary snake_case event names
    socket.on('join_conversation', handleJoin);
    socket.on('leave_conversation', handleLeave);
    socket.on('send_message', handleSend);
    socket.on('message_read', handleRead);
    socket.on('typing', (cid) => handleTyping(cid, true));
    socket.on('stop_typing', (cid) => handleTyping(cid, false));

    // Existing colon-style aliases kept for backwards compatibility
    socket.on('conversation:join', handleJoin);
    socket.on('conversation:leave', handleLeave);
    socket.on('message:send', handleSend);
    socket.on('messages:read', handleRead);
    socket.on('typing:start', (cid) => handleTyping(cid, true));
    socket.on('typing:stop', (cid) => handleTyping(cid, false));

    socket.on('disconnect', () => {
      const nextCount = (onlineCounts.get(user.id) || 1) - 1;
      if (nextCount <= 0) {
        onlineCounts.delete(user.id);
        io.emit('presence:update', { userId: user.id, online: false });
      } else {
        onlineCounts.set(user.id, nextCount);
      }
    });
  });

  return io;
}
