import express from 'express';
import { z } from 'zod';
import {
  createRequireAuth,
  createRequireFullyVerifiedStudent,
} from '../middleware/auth.js';
import { createAuthRateLimiters } from '../middleware/rateLimit.js';
import {
  createAndEmitTextMessage,
  createNotification,
  emitSafe,
  formatMessage,
  getBlockStateBetween,
  getConversationForParticipant,
  insertSystemMessage,
  markConversationMessagesRead,
} from '../services/chatService.js';
import { withTransaction } from '../db/pool.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const reportSchema = z.object({
  reason: z
    .string({ required_error: 'Please select or enter a reason for reporting.' })
    .trim()
    .min(3, 'Reason must be at least 3 characters.')
    .max(100, 'Reason must be at most 100 characters.'),
  details: z.string().trim().max(1000).optional(),
});

function validateUuidParam(req, res, next) {
  if (!UUID_REGEX.test(req.params.id)) {
    return res.status(400).json({ error: 'Invalid conversation ID format.', code: 'INVALID_ID' });
  }
  next();
}

export function createChatRouter({
  getDb,
  getIo = () => null,
  config,
  rateLimitEnabled = true,
}) {
  const router = express.Router();
  const requireAuth = createRequireAuth({ getDb, config });
  const requireFullyVerified = createRequireFullyVerifiedStudent(config);
  const limiters = createAuthRateLimiters({ enabled: rateLimitEnabled });

  router.use(requireAuth, requireFullyVerified);

  // GET /api/conversations — List user's conversations with previews & unread counts
  // Strictly omits emails, student IDs, and private identity documents!
  router.get('/', async (req, res, next) => {
    try {
      const db = getDb();
      const search = String(req.query.search || '').trim().toLowerCase();

      const convRes = await db.query(
        `SELECT c.id, c.book_id, c.request_id, c.borrower_id, c.owner_id,
                c.last_message_at, c.created_at,
                b.title AS book_title, b.genre AS book_genre,
                b.sharing_type AS book_sharing_type,
                b.cover_image AS book_cover_image,
                br.status AS request_status, br.agreed_price, br.agreed_duration_days,
                bu.full_name AS borrower_name, bu.department AS borrower_department,
                bu.admission_year AS borrower_admission_year,
                ou.full_name AS owner_name, ou.department AS owner_department,
                ou.admission_year AS owner_admission_year
           FROM conversations c
           JOIN books b ON b.id = c.book_id
           JOIN borrowing_requests br ON br.id = c.request_id
           JOIN users bu ON bu.id = c.borrower_id
           JOIN users ou ON ou.id = c.owner_id
          WHERE c.borrower_id = $1 OR c.owner_id = $1
          ORDER BY COALESCE(c.last_message_at, c.created_at) DESC`,
        [req.user.id]
      );

      const conversations = [];
      let totalUnread = 0;

      for (const row of convRes.rows) {
        const isBorrower = row.borrower_id === req.user.id;
        const otherUser = isBorrower
          ? {
              id: row.owner_id,
              fullName: row.owner_name,
              department: row.owner_department,
              admissionYear: Number(row.owner_admission_year),
              roleLabel: 'Owner',
            }
          : {
              id: row.borrower_id,
              fullName: row.borrower_name,
              department: row.borrower_department,
              admissionYear: Number(row.borrower_admission_year),
              roleLabel: 'Borrower',
            };

        if (
          search &&
          !row.book_title.toLowerCase().includes(search) &&
          !otherUser.fullName.toLowerCase().includes(search)
        ) {
          continue;
        }

        const [lastMsgRes, unreadRes, blockState] = await Promise.all([
          db.query(
            `SELECT id, content, message_type, sender_id, created_at
               FROM messages
              WHERE conversation_id = $1
              ORDER BY created_at DESC
              LIMIT 1`,
            [row.id]
          ),
          db.query(
            `SELECT COUNT(*) AS count
               FROM messages m
               LEFT JOIN message_read_status mrs
                 ON mrs.message_id = m.id AND mrs.user_id = $2
              WHERE m.conversation_id = $1
                AND m.message_type = 'TEXT'
                AND m.sender_id <> $2
                AND mrs.id IS NULL`,
            [row.id, req.user.id]
          ),
          getBlockStateBetween(db, req.user.id, otherUser.id),
        ]);

        const unreadCount = Number(unreadRes.rows[0]?.count || 0);
        totalUnread += unreadCount;
        const lastMsg = lastMsgRes.rows[0] || null;

        conversations.push({
          id: row.id,
          bookId: row.book_id,
          requestId: row.request_id,
          bookTitle: row.book_title,
          bookGenre: row.book_genre,
          bookSharingType: row.book_sharing_type,
          bookCoverUrl: row.book_cover_image ? `/api/books/${row.book_id}/cover` : null,
          agreedPrice: Number(row.agreed_price).toFixed(2),
          agreedDurationDays: row.agreed_duration_days !== null ? Number(row.agreed_duration_days) : null,
          requestStatus: row.request_status,
          otherUser,
          lastMessage: lastMsg
            ? {
                id: lastMsg.id,
                content: lastMsg.content,
                messageType: lastMsg.message_type,
                senderId: lastMsg.sender_id,
                createdAt: lastMsg.created_at,
              }
            : null,
          lastMessageAt: row.last_message_at || row.created_at,
          unreadCount,
          blockState,
        });
      }

      return res.status(200).json({ conversations, totalUnread });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/conversations/:id — Full conversation metadata + borrowing confirmation state
  router.get('/:id', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const conv = await getConversationForParticipant(db, req.params.id, req.user.id);
      if (!conv) {
        return res.status(404).json({ error: 'Conversation not found.', code: 'NOT_FOUND' });
      }
      if (conv.forbidden) {
        return res.status(403).json({ error: 'Access denied to this conversation.', code: 'FORBIDDEN' });
      }

      const isBorrower = conv.borrower_id === req.user.id;
      const otherUser = isBorrower
        ? {
            id: conv.owner_id,
            fullName: conv.owner_name,
            department: conv.owner_department,
            admissionYear: Number(conv.owner_admission_year),
            roleLabel: 'Owner',
          }
        : {
            id: conv.borrower_id,
            fullName: conv.borrower_name,
            department: conv.borrower_department,
            admissionYear: Number(conv.borrower_admission_year),
            roleLabel: 'Borrower',
          };

      const [blockState, bwRes] = await Promise.all([
        getBlockStateBetween(db, req.user.id, otherUser.id),
        db.query(
          `SELECT id, owner_handover_confirmed, owner_handover_confirmed_at,
                  borrower_handover_confirmed, borrower_handover_confirmed_at,
                  borrowed_at, return_requested_at,
                  borrower_return_confirmed, borrower_return_confirmed_at,
                  owner_return_confirmed, owner_return_confirmed_at,
                  return_condition, returned_at, completed_at
             FROM borrowings
            WHERE request_id = $1`,
          [conv.request_id]
        ),
      ]);

      const bw = bwRes.rows[0] || null;

      return res.status(200).json({
        conversation: {
          id: conv.id,
          bookId: conv.book_id,
          requestId: conv.request_id,
          myRole: isBorrower ? 'BORROWER' : 'OWNER',
          book: {
            id: conv.book_id,
            title: conv.book_title,
            genre: conv.book_genre,
            condition: conv.book_condition,
            sharingType: conv.book_sharing_type,
            rentalPrice: Number(conv.book_rental_price).toFixed(2),
            rentalDurationDays: conv.book_rental_duration_days !== null ? Number(conv.book_rental_duration_days) : null,
            coverUrl: conv.book_cover_image ? `/api/books/${conv.book_id}/cover` : null,
            pickupLocation: conv.book_pickup_location,
            availableQuantity: Number(conv.book_available_quantity),
          },
          request: {
            id: conv.request_id,
            status: conv.request_status,
            sharingType: conv.book_sharing_type,
            agreedPrice: Number(conv.agreed_price).toFixed(2),
            agreedDurationDays: conv.agreed_duration_days !== null ? Number(conv.agreed_duration_days) : null,
            pickupLocation: conv.request_pickup_location,
            pickupDatetime: conv.pickup_datetime,
            expectedReturnDate: conv.expected_return_date,
            handoverCondition: conv.request_handover_condition,
            paymentVerified: Boolean(conv.payment_verified),
            paymentReference: conv.payment_reference || null,
            paymentVerifiedAt: conv.payment_verified_at,
            note: conv.request_note,
          },
          borrowing: bw
            ? {
                id: bw.id,
                ownerHandoverConfirmed: Boolean(bw.owner_handover_confirmed),
                ownerHandoverConfirmedAt: bw.owner_handover_confirmed_at,
                borrowerHandoverConfirmed: Boolean(bw.borrower_handover_confirmed),
                borrowerHandoverConfirmedAt: bw.borrower_handover_confirmed_at,
                borrowedAt: bw.borrowed_at,
                returnRequestedAt: bw.return_requested_at,
                borrowerReturnConfirmed: Boolean(bw.borrower_return_confirmed),
                borrowerReturnConfirmedAt: bw.borrower_return_confirmed_at,
                ownerReturnConfirmed: Boolean(bw.owner_return_confirmed),
                ownerReturnConfirmedAt: bw.owner_return_confirmed_at,
                returnCondition: bw.return_condition,
                returnedAt: bw.returned_at,
                completedAt: bw.completed_at,
              }
            : null,
          otherUser,
          blockState,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/conversations/:id/messages — Chronological message history
  router.get('/:id/messages', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const conv = await getConversationForParticipant(db, req.params.id, req.user.id);
      if (!conv) {
        return res.status(404).json({ error: 'Conversation not found.', code: 'NOT_FOUND' });
      }
      if (conv.forbidden) {
        return res.status(403).json({ error: 'Access denied to this conversation.', code: 'FORBIDDEN' });
      }

      const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
      const msgRes = await db.query(
        `SELECT m.id, m.conversation_id, m.sender_id, m.message_type,
                m.content, m.delivery_status, m.created_at,
                u.full_name AS sender_name
           FROM messages m
           LEFT JOIN users u ON u.id = m.sender_id
          WHERE m.conversation_id = $1
          ORDER BY m.created_at ASC
          LIMIT $2`,
        [req.params.id, limit]
      );

      const readRes = await db.query(
        `SELECT mrs.message_id, mrs.user_id
           FROM message_read_status mrs
           JOIN messages m ON m.id = mrs.message_id
          WHERE m.conversation_id = $1`,
        [req.params.id]
      );

      const readMap = new Map();
      for (const r of readRes.rows) {
        const list = readMap.get(r.message_id) || [];
        list.push(r.user_id);
        readMap.set(r.message_id, list);
      }

      return res.status(200).json({
        messages: msgRes.rows.map((row) => formatMessage(row, readMap.get(row.id) || [])),
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/conversations/:id/messages — Send message (rate limited)
  router.post(
    '/:id/messages',
    validateUuidParam,
    limiters.messageLimiter,
    async (req, res, next) => {
      try {
        const { message } = await createAndEmitTextMessage({
          db: getDb(),
          io: getIo(),
          conversationId: req.params.id,
          sender: req.user,
          rawContent: req.body?.content,
        });
        return res.status(201).json({ message });
      } catch (err) {
        next(err);
      }
    }
  );

  // PATCH & POST /api/conversations/:id/read — Mark messages read
  async function handleMarkRead(req, res, next) {
    try {
      const result = await markConversationMessagesRead({
        db: getDb(),
        io: getIo(),
        conversationId: req.params.id,
        userId: req.user.id,
      });
      return res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
  router.patch('/:id/read', validateUuidParam, handleMarkRead);
  router.post('/:id/read', validateUuidParam, handleMarkRead);

  // POST /api/conversations/:id/confirm-handover — Conversation-scoped dual handover confirmation
  router.post('/:id/confirm-handover', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const conv = await getConversationForParticipant(db, req.params.id, req.user.id);
      if (!conv) return res.status(404).json({ error: 'Conversation not found.', code: 'NOT_FOUND' });
      if (conv.forbidden) return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });

      const outcome = await withTransaction(async (client) => {
        const isOwner = conv.owner_id === req.user.id;
        if (conv.book_sharing_type === 'RENT' && Number(conv.agreed_price) > 0 && !conv.payment_verified) {
          const e = new Error('Payment must be verified before confirming book pickup handover.');
          e.statusCode = 409;
          e.code = 'PAYMENT_REQUIRED';
          throw e;
        }
        if (!['READY_FOR_PICKUP', 'PAYMENT_COMPLETED', 'ACCEPTED'].includes(conv.request_status)) {
          const e = new Error(`Handover cannot be confirmed in ${conv.request_status} status.`);
          e.statusCode = 409;
          throw e;
        }
        const col = isOwner ? 'owner_handover_confirmed' : 'borrower_handover_confirmed';
        const tsCol = isOwner ? 'owner_handover_confirmed_at' : 'borrower_handover_confirmed_at';
        await client.query(`UPDATE borrowings SET ${col} = TRUE, ${tsCol} = NOW() WHERE request_id = $1`, [conv.request_id]);
        const bw = (await client.query('SELECT owner_handover_confirmed, borrower_handover_confirmed FROM borrowings WHERE request_id = $1', [conv.request_id])).rows[0];
        const both = Boolean(bw?.owner_handover_confirmed && bw?.borrower_handover_confirmed);
        if (both) {
          await client.query('UPDATE borrowings SET borrowed_at = NOW() WHERE request_id = $1', [conv.request_id]);
          await client.query(`UPDATE borrowing_requests SET status = 'BORROWED' WHERE id = $1`, [conv.request_id]);
        }
        const sysMessage = await insertSystemMessage(client, {
          conversationId: conv.id,
          content: both
            ? `${req.user.full_name} confirmed handover. Both parties confirmed — status is now BORROWED.`
            : `${req.user.full_name} confirmed book handover. Waiting for the other party.`,
        });
        const otherId = isOwner ? conv.borrower_id : conv.owner_id;
        const notification = await createNotification(client, {
          userId: otherId,
          type: 'PICKUP_CONFIRMED',
          title: both ? 'Book handover complete' : 'Pickup confirmation received',
          body: both ? `"${conv.book_title}" is now marked BORROWED.` : `${req.user.full_name} confirmed pickup handover.`,
          conversationId: conv.id,
          requestId: conv.request_id,
        });
        return { sysMessage, notification, otherId, status: both ? 'BORROWED' : conv.request_status };
      }, db);

      const io = getIo();
      emitSafe(io, `conv:${conv.id}`, 'message:new', outcome.sysMessage);
      emitSafe(io, `conv:${conv.id}`, 'receive_message', outcome.sysMessage);
      emitSafe(io, `conv:${conv.id}`, 'request:updated', { conversationId: conv.id, status: outcome.status });
      emitSafe(io, `user:${outcome.otherId}`, 'notification:new', outcome.notification);
      return res.status(200).json({ status: outcome.status, message: outcome.sysMessage });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/conversations/:id/request-return — Borrower requests return from conversation
  router.post('/:id/request-return', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const conv = await getConversationForParticipant(db, req.params.id, req.user.id);
      if (!conv) return res.status(404).json({ error: 'Conversation not found.', code: 'NOT_FOUND' });
      if (conv.forbidden) return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
      if (conv.borrower_id !== req.user.id) {
        return res.status(403).json({ error: 'Only the borrower can request a book return.', code: 'FORBIDDEN' });
      }
      if (conv.request_status !== 'BORROWED') {
        return res.status(409).json({ error: 'Return can only be requested when status is BORROWED.' });
      }
      const outcome = await withTransaction(async (client) => {
        await client.query(`UPDATE borrowing_requests SET status = 'RETURN_REQUESTED' WHERE id = $1`, [conv.request_id]);
        await client.query('UPDATE borrowings SET return_requested_at = NOW() WHERE request_id = $1', [conv.request_id]);
        const sysMessage = await insertSystemMessage(client, {
          conversationId: conv.id,
          content: `${req.user.full_name} requested to return "${conv.book_title}". Status: RETURN_REQUESTED.`,
        });
        const notification = await createNotification(client, {
          userId: conv.owner_id,
          type: 'RETURN_REQUESTED',
          title: 'Return requested',
          body: `${req.user.full_name} requested to return "${conv.book_title}".`,
          conversationId: conv.id,
          requestId: conv.request_id,
        });
        return { sysMessage, notification };
      }, db);
      const io = getIo();
      emitSafe(io, `conv:${conv.id}`, 'message:new', outcome.sysMessage);
      emitSafe(io, `conv:${conv.id}`, 'receive_message', outcome.sysMessage);
      emitSafe(io, `conv:${conv.id}`, 'request:updated', { conversationId: conv.id, status: 'RETURN_REQUESTED' });
      emitSafe(io, `user:${conv.owner_id}`, 'notification:new', outcome.notification);
      return res.status(200).json({ status: 'RETURN_REQUESTED', message: outcome.sysMessage });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/conversations/:id/confirm-return — Dual return confirmation from conversation
  router.post('/:id/confirm-return', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const conv = await getConversationForParticipant(db, req.params.id, req.user.id);
      if (!conv) return res.status(404).json({ error: 'Conversation not found.', code: 'NOT_FOUND' });
      if (conv.forbidden) return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
      if (!['BORROWED', 'RETURN_REQUESTED', 'RETURNED'].includes(conv.request_status)) {
        return res.status(409).json({ error: `Return cannot be confirmed in ${conv.request_status} status.` });
      }
      const outcome = await withTransaction(async (client) => {
        const isOwner = conv.owner_id === req.user.id;
        const col = isOwner ? 'owner_return_confirmed' : 'borrower_return_confirmed';
        const tsCol = isOwner ? 'owner_return_confirmed_at' : 'borrower_return_confirmed_at';
        const cond = typeof req.body?.returnCondition === 'string' ? req.body.returnCondition.trim().slice(0, 30) : null;
        await client.query(
          `UPDATE borrowings SET ${col} = TRUE, ${tsCol} = NOW(), return_condition = COALESCE($2, return_condition) WHERE request_id = $1`,
          [conv.request_id, cond]
        );
        const bw = (await client.query('SELECT owner_return_confirmed, borrower_return_confirmed FROM borrowings WHERE request_id = $1', [conv.request_id])).rows[0];
        const both = Boolean(bw?.owner_return_confirmed && bw?.borrower_return_confirmed);
        if (both) {
          await client.query('UPDATE borrowings SET returned_at = NOW(), completed_at = NOW() WHERE request_id = $1', [conv.request_id]);
          await client.query(`UPDATE borrowing_requests SET status = 'COMPLETED' WHERE id = $1`, [conv.request_id]);
        }
        const sysMessage = await insertSystemMessage(client, {
          conversationId: conv.id,
          content: both
            ? `${req.user.full_name} confirmed return. Both parties confirmed — exchange is now COMPLETED.`
            : `${req.user.full_name} confirmed book return. Waiting for the other party.`,
        });
        const otherId = isOwner ? conv.borrower_id : conv.owner_id;
        const notification = await createNotification(client, {
          userId: otherId,
          type: both ? 'COMPLETED' : 'RETURN_CONFIRMED',
          title: both ? 'Book exchange completed!' : 'Return confirmation received',
          body: both ? `Exchange for "${conv.book_title}" is COMPLETED.` : `${req.user.full_name} confirmed return.`,
          conversationId: conv.id,
          requestId: conv.request_id,
        });
        return { sysMessage, notification, otherId, status: both ? 'COMPLETED' : conv.request_status };
      }, db);
      const io = getIo();
      emitSafe(io, `conv:${conv.id}`, 'message:new', outcome.sysMessage);
      emitSafe(io, `conv:${conv.id}`, 'receive_message', outcome.sysMessage);
      emitSafe(io, `conv:${conv.id}`, 'request:updated', { conversationId: conv.id, status: outcome.status });
      emitSafe(io, `user:${outcome.otherId}`, 'notification:new', outcome.notification);
      return res.status(200).json({ status: outcome.status, message: outcome.sysMessage });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/conversations/:id/report — Report the other student
  router.post('/:id/report', validateUuidParam, async (req, res, next) => {
    try {
      const parsed = reportSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Report reason is required.',
          code: 'VALIDATION_ERROR',
        });
      }

      const db = getDb();
      const conv = await getConversationForParticipant(db, req.params.id, req.user.id);
      if (!conv) {
        return res.status(404).json({ error: 'Conversation not found.', code: 'NOT_FOUND' });
      }
      if (conv.forbidden) {
        return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
      }

      const reportedUserId = conv.borrower_id === req.user.id ? conv.owner_id : conv.borrower_id;

      const insertRes = await db.query(
        `INSERT INTO reports (reporter_id, reported_user_id, conversation_id, reason, details)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, status, created_at`,
        [req.user.id, reportedUserId, conv.id, parsed.data.reason, parsed.data.details || null]
      );

      return res.status(201).json({
        message: 'Report submitted securely for review. Thank you for helping keep BookBridge safe.',
        report: insertRes.rows[0],
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/conversations/:id/block — Block the other participant
  router.post('/:id/block', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const conv = await getConversationForParticipant(db, req.params.id, req.user.id);
      if (!conv) {
        return res.status(404).json({ error: 'Conversation not found.', code: 'NOT_FOUND' });
      }
      if (conv.forbidden) {
        return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
      }

      const blockedId = conv.borrower_id === req.user.id ? conv.owner_id : conv.borrower_id;
      await db.query(
        `INSERT INTO blocked_users (blocker_id, blocked_id)
         VALUES ($1, $2)
         ON CONFLICT (blocker_id, blocked_id) DO NOTHING`,
        [req.user.id, blockedId]
      );

      return res.status(200).json({
        message: 'Student blocked. They can no longer send you messages.',
        blocked: true,
      });
    } catch (err) {
      next(err);
    }
  });

  // DELETE /api/conversations/:id/block — Unblock the other participant
  router.delete('/:id/block', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const conv = await getConversationForParticipant(db, req.params.id, req.user.id);
      if (!conv) {
        return res.status(404).json({ error: 'Conversation not found.', code: 'NOT_FOUND' });
      }
      if (conv.forbidden) {
        return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
      }

      const blockedId = conv.borrower_id === req.user.id ? conv.owner_id : conv.borrower_id;
      await db.query(
        'DELETE FROM blocked_users WHERE blocker_id = $1 AND blocked_id = $2',
        [req.user.id, blockedId]
      );

      return res.status(200).json({
        message: 'Student unblocked.',
        blocked: false,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
