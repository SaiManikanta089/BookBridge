import express from 'express';
import {
  createRequireAuth,
  createRequireFullyVerifiedStudent,
} from '../middleware/auth.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createNotificationRouter({ getDb, config }) {
  const router = express.Router();
  const requireAuth = createRequireAuth({ getDb, config });
  const requireFullyVerified = createRequireFullyVerifiedStudent(config);

  router.use(requireAuth, requireFullyVerified);

  router.get('/', async (req, res, next) => {
    try {
      const db = getDb();
      const [listRes, countRes] = await Promise.all([
        db.query(
          `SELECT id, type, title, body, conversation_id, request_id, is_read, read_at, created_at
             FROM notifications
            WHERE user_id = $1
            ORDER BY created_at DESC
            LIMIT 60`,
          [req.user.id]
        ),
        db.query(
          'SELECT COUNT(*) AS count FROM notifications WHERE user_id = $1 AND is_read = FALSE',
          [req.user.id]
        ),
      ]);

      return res.status(200).json({
        unreadCount: Number(countRes.rows[0]?.count || 0),
        notifications: listRes.rows.map((row) => ({
          id: row.id,
          type: row.type,
          title: row.title,
          body: row.body,
          conversationId: row.conversation_id,
          requestId: row.request_id,
          isRead: Boolean(row.is_read),
          readAt: row.read_at,
          createdAt: row.created_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/read-all', async (req, res, next) => {
    try {
      const db = getDb();
      await db.query(
        `UPDATE notifications
            SET is_read = TRUE, read_at = NOW()
          WHERE user_id = $1 AND is_read = FALSE`,
        [req.user.id]
      );
      return res.status(200).json({ message: 'All notifications marked as read.' });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/read', async (req, res, next) => {
    try {
      if (!UUID_REGEX.test(req.params.id)) {
        return res.status(400).json({ error: 'Invalid notification ID.', code: 'INVALID_ID' });
      }
      const db = getDb();
      const result = await db.query(
        `UPDATE notifications
            SET is_read = TRUE, read_at = NOW()
          WHERE id = $1 AND user_id = $2
          RETURNING id`,
        [req.params.id, req.user.id]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Notification not found.', code: 'NOT_FOUND' });
      }
      return res.status(200).json({ message: 'Notification marked as read.' });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
