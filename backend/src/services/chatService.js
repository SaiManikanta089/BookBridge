export const MAX_MESSAGE_LENGTH = 2000;

export function sanitizeMessageText(raw) {
  if (typeof raw !== 'string') return '';
  // Remove non-printable ASCII control chars except newline & tab, then trim
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

export async function getConversationForParticipant(db, conversationId, userId) {
  const res = await db.query(
    `SELECT c.id, c.book_id, c.request_id, c.borrower_id, c.owner_id,
            c.last_message_at, c.created_at, c.updated_at,
            b.title AS book_title, b.genre AS book_genre,
            b.condition AS book_condition, b.sharing_type AS book_sharing_type,
            b.rental_price AS book_rental_price,
            b.rental_duration_days AS book_rental_duration_days,
            b.cover_image AS book_cover_image,
            b.pickup_location AS book_pickup_location,
            b.available_quantity AS book_available_quantity,
            br.status AS request_status, br.agreed_price, br.agreed_duration_days,
            br.pickup_location AS request_pickup_location, br.pickup_datetime,
            br.expected_return_date, br.handover_condition AS request_handover_condition,
            br.payment_verified, br.payment_reference, br.payment_verified_at,
            br.note AS request_note,
            bu.full_name AS borrower_name, bu.department AS borrower_department,
            bu.admission_year AS borrower_admission_year,
            ou.full_name AS owner_name, ou.department AS owner_department,
            ou.admission_year AS owner_admission_year
       FROM conversations c
       JOIN books b ON b.id = c.book_id
       JOIN borrowing_requests br ON br.id = c.request_id
       JOIN users bu ON bu.id = c.borrower_id
       JOIN users ou ON ou.id = c.owner_id
      WHERE c.id = $1`,
    [conversationId]
  );

  const row = res.rows[0];
  if (!row) return null;
  if (row.borrower_id !== userId && row.owner_id !== userId) {
    return { forbidden: true };
  }
  return row;
}

export async function getBlockStateBetween(db, userId, otherUserId) {
  const res = await db.query(
    `SELECT blocker_id, blocked_id
       FROM blocked_users
      WHERE (blocker_id = $1 AND blocked_id = $2)
         OR (blocker_id = $2 AND blocked_id = $1)`,
    [userId, otherUserId]
  );

  let blockedByMe = false;
  let blockedByOther = false;
  for (const row of res.rows) {
    if (row.blocker_id === userId) blockedByMe = true;
    if (row.blocker_id === otherUserId) blockedByOther = true;
  }
  return { blockedByMe, blockedByOther, anyBlocked: blockedByMe || blockedByOther };
}

export async function insertSystemMessage(db, { conversationId, content }) {
  const cleaned = sanitizeMessageText(content).slice(0, MAX_MESSAGE_LENGTH);
  const msgRes = await db.query(
    `INSERT INTO messages (conversation_id, sender_id, message_type, content, delivery_status)
     VALUES ($1, NULL, 'SYSTEM', $2, 'DELIVERED')
     RETURNING id, conversation_id, sender_id, message_type, content, delivery_status, created_at`,
    [conversationId, cleaned]
  );
  await db.query(
    'UPDATE conversations SET last_message_at = NOW() WHERE id = $1',
    [conversationId]
  );
  return formatMessage(msgRes.rows[0], []);
}

export async function createNotification(
  db,
  { userId, type, title, body, conversationId = null, requestId = null }
) {
  const res = await db.query(
    `INSERT INTO notifications (user_id, type, title, body, conversation_id, request_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, user_id, type, title, body, conversation_id, request_id, is_read, read_at, created_at`,
    [userId, type, title.slice(0, 160), body.slice(0, 1000), conversationId, requestId]
  );
  const row = res.rows[0];
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    title: row.title,
    body: row.body,
    conversationId: row.conversation_id,
    requestId: row.request_id,
    isRead: Boolean(row.is_read),
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

export function formatMessage(row, readByUserIds = []) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderName: row.sender_name || (row.message_type === 'SYSTEM' ? 'BookBridge System' : undefined),
    messageType: row.message_type,
    content: row.content,
    deliveryStatus: row.delivery_status,
    readBy: readByUserIds,
    createdAt: row.created_at,
  };
}

export function emitSafe(io, room, event, payload) {
  if (!io || !room) return;
  io.to(room).emit(event, payload);
}

export async function createAndEmitTextMessage({
  db,
  io,
  conversationId,
  sender,
  rawContent,
}) {
  const content = sanitizeMessageText(rawContent);
  if (!content) {
    const err = new Error('Message cannot be empty.');
    err.statusCode = 400;
    err.code = 'EMPTY_MESSAGE';
    throw err;
  }
  if (content.length > MAX_MESSAGE_LENGTH) {
    const err = new Error(`Message must be at most ${MAX_MESSAGE_LENGTH} characters.`);
    err.statusCode = 400;
    err.code = 'MESSAGE_TOO_LONG';
    throw err;
  }

  const conv = await getConversationForParticipant(db, conversationId, sender.id);
  if (!conv) {
    const err = new Error('Conversation not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (conv.forbidden) {
    const err = new Error('You do not have access to this conversation.');
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }

  const recipientId = conv.borrower_id === sender.id ? conv.owner_id : conv.borrower_id;
  const blockState = await getBlockStateBetween(db, sender.id, recipientId);
  if (blockState.anyBlocked) {
    const err = new Error(
      blockState.blockedByMe
        ? 'You have blocked this student. Unblock them to send messages.'
        : 'Messaging is unavailable for this conversation.'
    );
    err.statusCode = 403;
    err.code = 'USER_BLOCKED';
    throw err;
  }

  const msgRes = await db.query(
    `INSERT INTO messages (conversation_id, sender_id, message_type, content, delivery_status)
     VALUES ($1, $2, 'TEXT', $3, 'DELIVERED')
     RETURNING id, conversation_id, sender_id, message_type, content, delivery_status, created_at`,
    [conversationId, sender.id, content]
  );

  await db.query(
    'UPDATE conversations SET last_message_at = NOW() WHERE id = $1',
    [conversationId]
  );

  const message = formatMessage(
    { ...msgRes.rows[0], sender_name: sender.full_name },
    [sender.id]
  );

  // Mark sender's own message as read by sender
  await db.query(
    `INSERT INTO message_read_status (message_id, user_id)
     VALUES ($1, $2)
     ON CONFLICT (message_id, user_id) DO NOTHING`,
    [message.id, sender.id]
  );

  const notification = await createNotification(db, {
    userId: recipientId,
    type: 'NEW_MESSAGE',
    title: `New message from ${sender.full_name}`,
    body: `${conv.book_title}: ${content.slice(0, 120)}`,
    conversationId,
    requestId: conv.request_id,
  });

  emitSafe(io, `conv:${conversationId}`, 'message:new', message);
  emitSafe(io, `conv:${conversationId}`, 'receive_message', message);
  emitSafe(io, `user:${recipientId}`, 'conversation:updated', { conversationId, lastMessage: message });
  emitSafe(io, `user:${sender.id}`, 'conversation:updated', { conversationId, lastMessage: message });
  emitSafe(io, `user:${recipientId}`, 'notification:new', notification);

  return { message, notification, recipientId };
}

export async function markConversationMessagesRead({ db, io, conversationId, userId }) {
  const conv = await getConversationForParticipant(db, conversationId, userId);
  if (!conv) {
    const err = new Error('Conversation not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (conv.forbidden) {
    const err = new Error('You do not have access to this conversation.');
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }

  const unreadRes = await db.query(
    `SELECT m.id
       FROM messages m
       LEFT JOIN message_read_status mrs
         ON mrs.message_id = m.id AND mrs.user_id = $2
      WHERE m.conversation_id = $1
        AND (m.sender_id IS NULL OR m.sender_id <> $2)
        AND mrs.id IS NULL`,
    [conversationId, userId]
  );

  const messageIds = unreadRes.rows.map((r) => r.id);
  for (const msgId of messageIds) {
    await db.query(
      `INSERT INTO message_read_status (message_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT (message_id, user_id) DO NOTHING`,
      [msgId, userId]
    );
  }

  if (messageIds.length > 0) {
    await db.query(
      `UPDATE messages
          SET delivery_status = 'READ'
        WHERE conversation_id = $1
          AND sender_id IS NOT NULL
          AND sender_id <> $2`,
      [conversationId, userId]
    );

    const readPayload = {
      conversationId,
      readByUserId: userId,
      messageIds,
      readAt: new Date().toISOString(),
    };
    emitSafe(io, `conv:${conversationId}`, 'messages:read', readPayload);
    emitSafe(io, `conv:${conversationId}`, 'message_read', readPayload);
  }

  // Also clear NEW_MESSAGE notifications for this conversation
  await db.query(
    `UPDATE notifications
        SET is_read = TRUE, read_at = NOW()
      WHERE user_id = $1 AND conversation_id = $2 AND type = 'NEW_MESSAGE' AND is_read = FALSE`,
    [userId, conversationId]
  );

  return { markedCount: messageIds.length, messageIds };
}
