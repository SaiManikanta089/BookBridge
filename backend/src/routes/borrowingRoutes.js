import express from 'express';
import { z } from 'zod';
import { withTransaction } from '../db/pool.js';
import {
  createRequireAuth,
  createRequireFullyVerifiedStudent,
} from '../middleware/auth.js';
import {
  createNotification,
  emitSafe,
  getBlockStateBetween,
  insertSystemMessage,
} from '../services/chatService.js';
import { BOOK_CONDITIONS } from '../validation/bookSchemas.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TERMINAL_STATUSES = new Set(['REJECTED', 'CANCELLED', 'COMPLETED']);

const createRequestSchema = z.object({
  bookId: z.string().regex(UUID_REGEX, 'Valid book ID is required.'),
  note: z.string().trim().max(500).optional(),
  pickupLocation: z.string().trim().min(2).max(200).optional(),
  pickupDatetime: z.string().datetime({ offset: true }).optional().or(z.literal('')),
});

const coordinationSchema = z.object({
  pickupLocation: z.string().trim().min(2).max(200).optional(),
  pickupDatetime: z.string().optional(),
  expectedReturnDate: z.string().optional(),
  handoverCondition: z.enum(BOOK_CONDITIONS).optional(),
});

const verifyPaymentSchema = z.object({
  paymentReference: z
    .string({ required_error: 'A payment reference or receipt note is required.' })
    .trim()
    .min(3, 'Payment reference must be at least 3 characters.')
    .max(120, 'Payment reference must be at most 120 characters.'),
});

const confirmReturnSchema = z.object({
  returnCondition: z.enum(BOOK_CONDITIONS).optional(),
});

function validateUuidParam(req, res, next) {
  if (!UUID_REGEX.test(req.params.id)) {
    return res.status(400).json({ error: 'Invalid request ID format.', code: 'INVALID_ID' });
  }
  next();
}

function formatRequestRow(row) {
  return {
    id: row.id,
    bookId: row.book_id,
    bookTitle: row.book_title,
    bookGenre: row.book_genre,
    bookCondition: row.book_condition,
    bookCoverUrl: row.book_cover_image ? `/api/books/${row.book_id}/cover` : null,
    borrowerId: row.borrower_id,
    borrowerName: row.borrower_name,
    borrowerDepartment: row.borrower_department,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    ownerDepartment: row.owner_department,
    conversationId: row.conversation_id || null,
    status: row.status,
    sharingType: row.sharing_type,
    agreedPrice: Number(row.agreed_price).toFixed(2),
    agreedDurationDays: row.agreed_duration_days !== null ? Number(row.agreed_duration_days) : null,
    pickupLocation: row.pickup_location,
    pickupDatetime: row.pickup_datetime,
    expectedReturnDate: row.expected_return_date,
    handoverCondition: row.handover_condition,
    note: row.note,
    paymentVerified: Boolean(row.payment_verified),
    paymentReference: row.payment_reference || null,
    paymentVerifiedAt: row.payment_verified_at,
    borrowing: row.borrowing_id
      ? {
          id: row.borrowing_id,
          ownerHandoverConfirmed: Boolean(row.owner_handover_confirmed),
          ownerHandoverConfirmedAt: row.owner_handover_confirmed_at,
          borrowerHandoverConfirmed: Boolean(row.borrower_handover_confirmed),
          borrowerHandoverConfirmedAt: row.borrower_handover_confirmed_at,
          borrowedAt: row.borrowed_at,
          returnRequestedAt: row.return_requested_at,
          borrowerReturnConfirmed: Boolean(row.borrower_return_confirmed),
          borrowerReturnConfirmedAt: row.borrower_return_confirmed_at,
          ownerReturnConfirmed: Boolean(row.owner_return_confirmed),
          ownerReturnConfirmedAt: row.owner_return_confirmed_at,
          returnCondition: row.return_condition,
          returnedAt: row.returned_at,
          completedAt: row.completed_at,
        }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const BASE_SELECT = `
  SELECT br.id, br.book_id, br.borrower_id, br.owner_id, br.status,
         br.sharing_type, br.agreed_price, br.agreed_duration_days,
         br.pickup_location, br.pickup_datetime, br.expected_return_date,
         br.handover_condition, br.note, br.payment_verified,
         br.payment_reference, br.payment_verified_at,
         br.created_at, br.updated_at,
         b.title AS book_title, b.genre AS book_genre,
         b.condition AS book_condition, b.cover_image AS book_cover_image,
         bu.full_name AS borrower_name, bu.department AS borrower_department,
         ou.full_name AS owner_name, ou.department AS owner_department,
         c.id AS conversation_id,
         bw.id AS borrowing_id,
         bw.owner_handover_confirmed, bw.owner_handover_confirmed_at,
         bw.borrower_handover_confirmed, bw.borrower_handover_confirmed_at,
         bw.borrowed_at, bw.return_requested_at,
         bw.borrower_return_confirmed, bw.borrower_return_confirmed_at,
         bw.owner_return_confirmed, bw.owner_return_confirmed_at,
         bw.return_condition, bw.returned_at, bw.completed_at
    FROM borrowing_requests br
    JOIN books b ON b.id = br.book_id
    JOIN users bu ON bu.id = br.borrower_id
    JOIN users ou ON ou.id = br.owner_id
    LEFT JOIN conversations c ON c.request_id = br.id
    LEFT JOIN borrowings bw ON bw.request_id = br.id
`;

export function createBorrowingRouter({ getDb, getIo = () => null, config }) {
  const router = express.Router();
  const requireAuth = createRequireAuth({ getDb, config });
  const requireFullyVerified = createRequireFullyVerifiedStudent(config);

  router.use(requireAuth, requireFullyVerified);

  async function emitWorkflowUpdate({ io, conversationId, requestRow, sysMessage, recipientId, notification }) {
    if (sysMessage && conversationId) {
      emitSafe(io, `conv:${conversationId}`, 'message:new', sysMessage);
    }
    if (conversationId) {
      emitSafe(io, `conv:${conversationId}`, 'request:updated', requestRow);
    }
    emitSafe(io, `user:${requestRow.borrowerId}`, 'conversation:updated', { conversationId });
    emitSafe(io, `user:${requestRow.ownerId}`, 'conversation:updated', { conversationId });
    if (recipientId && notification) {
      emitSafe(io, `user:${recipientId}`, 'notification:new', notification);
    }
  }

  // POST /api/borrowing-requests — Create borrowing/rental request + unique chat conversation
  router.post('/', async (req, res, next) => {
    try {
      const parsed = createRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid borrowing request.',
          code: 'VALIDATION_ERROR',
        });
      }

      const { bookId, note, pickupLocation, pickupDatetime } = parsed.data;
      const borrowerId = req.user.id;
      const db = getDb();

      const outcome = await withTransaction(async (client) => {
        const bookRes = await client.query(
          `SELECT id, title, owner_id, sharing_type, rental_price,
                  rental_duration_days, pickup_location, condition, available_quantity
             FROM books
            WHERE id = $1`,
          [bookId]
        );
        const book = bookRes.rows[0];
        if (!book) {
          const e = new Error('Book not found.');
          e.statusCode = 404;
          e.code = 'NOT_FOUND';
          throw e;
        }
        if (book.owner_id === borrowerId) {
          const e = new Error('You cannot request to borrow your own book.');
          e.statusCode = 400;
          e.code = 'SELF_BORROW';
          throw e;
        }
        if (Number(book.available_quantity) < 1) {
          const e = new Error('This book is currently unavailable.');
          e.statusCode = 409;
          e.code = 'BOOK_UNAVAILABLE';
          throw e;
        }

        const blockState = await getBlockStateBetween(client, borrowerId, book.owner_id);
        if (blockState.anyBlocked) {
          const e = new Error('You cannot send a request to this student.');
          e.statusCode = 403;
          e.code = 'USER_BLOCKED';
          throw e;
        }

        // Prevent duplicate active request from same borrower for same book; return existing conversation
        const activeExisting = await client.query(
          `SELECT br.id, c.id AS conversation_id, br.status
             FROM borrowing_requests br
             LEFT JOIN conversations c ON c.request_id = br.id
            WHERE br.book_id = $1
              AND br.borrower_id = $2
              AND br.status NOT IN ('REJECTED', 'CANCELLED', 'COMPLETED')
            LIMIT 1`,
          [book.id, borrowerId]
        );

        if (activeExisting.rowCount > 0) {
          return {
            existing: true,
            requestId: activeExisting.rows[0].id,
            conversationId: activeExisting.rows[0].conversation_id,
          };
        }

        const reqInsert = await client.query(
          `INSERT INTO borrowing_requests (
             book_id, borrower_id, owner_id, status, sharing_type,
             agreed_price, agreed_duration_days, pickup_location,
             pickup_datetime, handover_condition, note, payment_verified
           )
           VALUES ($1, $2, $3, 'REQUESTED', $4, $5, $6, $7, $8, $9, $10, FALSE)
           RETURNING id`,
          [
            book.id,
            borrowerId,
            book.owner_id,
            book.sharing_type,
            book.rental_price,
            book.rental_duration_days,
            pickupLocation || book.pickup_location,
            pickupDatetime || null,
            book.condition,
            note || null,
          ]
        );

        const requestId = reqInsert.rows[0].id;

        // Create unique conversation tied to (book_id, borrower_id, owner_id, request_id)
        const convInsert = await client.query(
          `INSERT INTO conversations (book_id, request_id, borrower_id, owner_id, last_message_at)
           VALUES ($1, $2, $3, $4, NOW())
           RETURNING id`,
          [book.id, requestId, borrowerId, book.owner_id]
        );
        const conversationId = convInsert.rows[0].id;

        const termsText =
          book.sharing_type === 'FREE'
            ? 'Free borrowing (₹0)'
            : `Rental: ₹${Number(book.rental_price).toFixed(2)} for ${book.rental_duration_days} days`;

        const sysMessage = await insertSystemMessage(client, {
          conversationId,
          content: `${req.user.full_name} sent a ${book.sharing_type === 'FREE' ? 'borrowing' : 'rental'} request for "${book.title}". ${termsText}. Pickup: ${pickupLocation || book.pickup_location}.${note ? ` Note: ${note}` : ''}`,
        });

        const notification = await createNotification(client, {
          userId: book.owner_id,
          type: 'BORROW_REQUEST',
          title: `New ${book.sharing_type === 'FREE' ? 'borrowing' : 'rental'} request`,
          body: `${req.user.full_name} requested "${book.title}".`,
          conversationId,
          requestId,
        });

        const fullRes = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [requestId]);
        return {
          existing: false,
          request: formatRequestRow(fullRes.rows[0]),
          conversationId,
          sysMessage,
          notification,
          ownerId: book.owner_id,
        };
      }, db);

      if (outcome.existing) {
        const fullRes = await db.query(`${BASE_SELECT} WHERE br.id = $1`, [outcome.requestId]);
        return res.status(200).json({
          message: 'You already have an active request for this book. Opening your existing conversation.',
          existing: true,
          request: formatRequestRow(fullRes.rows[0]),
          conversationId: outcome.conversationId,
        });
      }

      const io = getIo();
      await emitWorkflowUpdate({
        io,
        conversationId: outcome.conversationId,
        requestRow: outcome.request,
        sysMessage: outcome.sysMessage,
        recipientId: outcome.ownerId,
        notification: outcome.notification,
      });

      return res.status(201).json({
        message: 'Request sent and chat conversation opened.',
        request: outcome.request,
        conversationId: outcome.conversationId,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/borrowing-requests — User's incoming & outgoing requests
  router.get('/', async (req, res, next) => {
    try {
      const db = getDb();
      const roleFilter = String(req.query.role || 'all').toLowerCase();
      let whereClause = 'WHERE (br.borrower_id = $1 OR br.owner_id = $1)';
      if (roleFilter === 'borrowed' || roleFilter === 'outgoing') {
        whereClause = 'WHERE br.borrower_id = $1';
      } else if (roleFilter === 'incoming' || roleFilter === 'owner') {
        whereClause = 'WHERE br.owner_id = $1';
      }

      const result = await db.query(
        `${BASE_SELECT} ${whereClause} ORDER BY br.updated_at DESC LIMIT 100`,
        [req.user.id]
      );

      return res.status(200).json({
        requests: result.rows.map(formatRequestRow),
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/borrowing-requests/:id
  router.get('/:id', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const result = await db.query(`${BASE_SELECT} WHERE br.id = $1`, [req.params.id]);
      const row = result.rows[0];
      if (!row) {
        return res.status(404).json({ error: 'Borrowing request not found.', code: 'NOT_FOUND' });
      }
      if (row.borrower_id !== req.user.id && row.owner_id !== req.user.id && !['ADMIN', 'SUPER_ADMIN'].includes(req.user.role)) {
        return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
      }
      return res.status(200).json({ request: formatRequestRow(row) });
    } catch (err) {
      next(err);
    }
  });

  // PATCH /api/borrowing-requests/:id/coordination — Update pickup location/time, return date, condition
  router.patch('/:id/coordination', validateUuidParam, async (req, res, next) => {
    try {
      const parsed = coordinationSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid coordination details.',
          code: 'VALIDATION_ERROR',
        });
      }

      const db = getDb();
      const outcome = await withTransaction(async (client) => {
        const resRow = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [req.params.id]);
        const row = resRow.rows[0];
        if (!row) {
          const e = new Error('Borrowing request not found.');
          e.statusCode = 404;
          throw e;
        }
        if (row.borrower_id !== req.user.id && row.owner_id !== req.user.id) {
          const e = new Error('Only participants can update exchange coordination details.');
          e.statusCode = 403;
          throw e;
        }
        if (TERMINAL_STATUSES.has(row.status)) {
          const e = new Error('Cannot update coordination details for a closed request.');
          e.statusCode = 409;
          throw e;
        }

        const updates = [];
        const params = [];
        const summaryParts = [];

        if (parsed.data.pickupLocation) {
          params.push(parsed.data.pickupLocation);
          updates.push(`pickup_location = $${params.length}`);
          summaryParts.push(`Location: ${parsed.data.pickupLocation}`);
        }
        if (parsed.data.pickupDatetime !== undefined) {
          const dtVal = parsed.data.pickupDatetime ? new Date(parsed.data.pickupDatetime) : null;
          if (dtVal && Number.isNaN(dtVal.getTime())) {
            const e = new Error('Invalid pickup date/time.');
            e.statusCode = 400;
            throw e;
          }
          params.push(dtVal ? dtVal.toISOString() : null);
          updates.push(`pickup_datetime = $${params.length}`);
          if (dtVal) summaryParts.push(`Pickup: ${dtVal.toLocaleString('en-IN')}`);
        }
        if (parsed.data.expectedReturnDate !== undefined) {
          params.push(parsed.data.expectedReturnDate || null);
          updates.push(`expected_return_date = $${params.length}`);
          if (parsed.data.expectedReturnDate) {
            summaryParts.push(`Return date: ${parsed.data.expectedReturnDate}`);
          }
        }
        if (parsed.data.handoverCondition) {
          params.push(parsed.data.handoverCondition);
          updates.push(`handover_condition = $${params.length}`);
          summaryParts.push(`Condition: ${parsed.data.handoverCondition}`);
        }

        if (updates.length === 0) {
          const e = new Error('No coordination fields provided.');
          e.statusCode = 400;
          throw e;
        }

        params.push(row.id);
        await client.query(
          `UPDATE borrowing_requests SET ${updates.join(', ')} WHERE id = $${params.length}`,
          params
        );

        const sysMessage = await insertSystemMessage(client, {
          conversationId: row.conversation_id,
          content: `${req.user.full_name} updated handover details — ${summaryParts.join(' · ')}.`,
        });

        const updatedRes = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [row.id]);
        const otherId = row.borrower_id === req.user.id ? row.owner_id : row.borrower_id;

        return {
          request: formatRequestRow(updatedRes.rows[0]),
          conversationId: row.conversation_id,
          sysMessage,
          otherId,
        };
      }, db);

      await emitWorkflowUpdate({
        io: getIo(),
        conversationId: outcome.conversationId,
        requestRow: outcome.request,
        sysMessage: outcome.sysMessage,
      });

      return res.status(200).json({ request: outcome.request });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/borrowing-requests/:id/accept (owner only)
  router.post('/:id/accept', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const outcome = await withTransaction(async (client) => {
        const resRow = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [req.params.id]);
        const row = resRow.rows[0];
        if (!row) {
          const e = new Error('Borrowing request not found.');
          e.statusCode = 404;
          throw e;
        }
        if (row.owner_id !== req.user.id) {
          const e = new Error('Only the book owner can accept this request.');
          e.statusCode = 403;
          throw e;
        }
        if (row.status !== 'REQUESTED') {
          const e = new Error(`Cannot accept a request currently in ${row.status} status.`);
          e.statusCode = 409;
          throw e;
        }

        const isPaid = row.sharing_type === 'RENT' && Number(row.agreed_price) > 0;
        const nextStatus = isPaid ? 'PAYMENT_PENDING' : 'READY_FOR_PICKUP';

        await client.query(
          'UPDATE borrowing_requests SET status = $1 WHERE id = $2',
          [nextStatus, row.id]
        );

        await client.query(
          `INSERT INTO borrowings (request_id, book_id, borrower_id, owner_id, handover_condition)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (request_id) DO NOTHING`,
          [row.id, row.book_id, row.borrower_id, row.owner_id, row.handover_condition || row.book_condition]
        );

        const sysMessage = await insertSystemMessage(client, {
          conversationId: row.conversation_id,
          content: isPaid
            ? `Request ACCEPTED by ${req.user.full_name}. Status: PAYMENT_PENDING — payment of ₹${Number(row.agreed_price).toFixed(2)} must be verified before pickup handover.`
            : `Request ACCEPTED by ${req.user.full_name}. Status: READY_FOR_PICKUP — coordinate your pickup time and confirm handover together.`,
        });

        const notification = await createNotification(client, {
          userId: row.borrower_id,
          type: 'REQUEST_ACCEPTED',
          title: 'Book request accepted!',
          body: isPaid
            ? `Your rental request for "${row.book_title}" was accepted. Complete & verify payment before pickup.`
            : `Your request for "${row.book_title}" was accepted and is ready for pickup.`,
          conversationId: row.conversation_id,
          requestId: row.id,
        });

        const updatedRes = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [row.id]);
        return {
          request: formatRequestRow(updatedRes.rows[0]),
          conversationId: row.conversation_id,
          sysMessage,
          notification,
          recipientId: row.borrower_id,
        };
      }, db);

      await emitWorkflowUpdate({ io: getIo(), ...outcome, requestRow: outcome.request });
      return res.status(200).json({ request: outcome.request });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/borrowing-requests/:id/reject (owner only)
  router.post('/:id/reject', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const reason = String(req.body?.reason || '').trim().slice(0, 300);

      const outcome = await withTransaction(async (client) => {
        const resRow = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [req.params.id]);
        const row = resRow.rows[0];
        if (!row) {
          const e = new Error('Borrowing request not found.');
          e.statusCode = 404;
          throw e;
        }
        if (row.owner_id !== req.user.id) {
          const e = new Error('Only the book owner can reject this request.');
          e.statusCode = 403;
          throw e;
        }
        if (row.status !== 'REQUESTED') {
          const e = new Error(`Cannot reject a request in ${row.status} status.`);
          e.statusCode = 409;
          throw e;
        }

        await client.query(`UPDATE borrowing_requests SET status = 'REJECTED' WHERE id = $1`, [row.id]);

        const sysMessage = await insertSystemMessage(client, {
          conversationId: row.conversation_id,
          content: `Request REJECTED by ${req.user.full_name}.${reason ? ` Reason: ${reason}` : ''}`,
        });

        const notification = await createNotification(client, {
          userId: row.borrower_id,
          type: 'REQUEST_REJECTED',
          title: 'Book request declined',
          body: `Your request for "${row.book_title}" was declined.`,
          conversationId: row.conversation_id,
          requestId: row.id,
        });

        const updatedRes = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [row.id]);
        return {
          request: formatRequestRow(updatedRes.rows[0]),
          conversationId: row.conversation_id,
          sysMessage,
          notification,
          recipientId: row.borrower_id,
        };
      }, db);

      await emitWorkflowUpdate({ io: getIo(), ...outcome, requestRow: outcome.request });
      return res.status(200).json({ request: outcome.request });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/borrowing-requests/:id/cancel (borrower or owner before BORROWED)
  router.post('/:id/cancel', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const outcome = await withTransaction(async (client) => {
        const resRow = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [req.params.id]);
        const row = resRow.rows[0];
        if (!row) {
          const e = new Error('Borrowing request not found.');
          e.statusCode = 404;
          throw e;
        }
        if (row.borrower_id !== req.user.id && row.owner_id !== req.user.id) {
          const e = new Error('Only participants can cancel this request.');
          e.statusCode = 403;
          throw e;
        }
        if (!['REQUESTED', 'ACCEPTED', 'PAYMENT_PENDING', 'READY_FOR_PICKUP'].includes(row.status)) {
          const e = new Error(`Cannot cancel a request currently in ${row.status} status.`);
          e.statusCode = 409;
          throw e;
        }

        await client.query(`UPDATE borrowing_requests SET status = 'CANCELLED' WHERE id = $1`, [row.id]);

        const otherId = row.borrower_id === req.user.id ? row.owner_id : row.borrower_id;
        const sysMessage = await insertSystemMessage(client, {
          conversationId: row.conversation_id,
          content: `Request CANCELLED by ${req.user.full_name}.`,
        });

        const notification = await createNotification(client, {
          userId: otherId,
          type: 'REQUEST_CANCELLED',
          title: 'Book request cancelled',
          body: `${req.user.full_name} cancelled the request for "${row.book_title}".`,
          conversationId: row.conversation_id,
          requestId: row.id,
        });

        const updatedRes = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [row.id]);
        return {
          request: formatRequestRow(updatedRes.rows[0]),
          conversationId: row.conversation_id,
          sysMessage,
          notification,
          recipientId: otherId,
        };
      }, db);

      await emitWorkflowUpdate({ io: getIo(), ...outcome, requestRow: outcome.request });
      return res.status(200).json({ request: outcome.request });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/borrowing-requests/:id/verify-payment (owner or ADMIN only — borrower CANNOT self-verify!)
  router.post('/:id/verify-payment', validateUuidParam, async (req, res, next) => {
    try {
      const parsed = verifyPaymentSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Payment reference is required.',
          code: 'VALIDATION_ERROR',
        });
      }

      const db = getDb();
      const outcome = await withTransaction(async (client) => {
        const resRow = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [req.params.id]);
        const row = resRow.rows[0];
        if (!row) {
          const e = new Error('Borrowing request not found.');
          e.statusCode = 404;
          throw e;
        }
        if (row.owner_id !== req.user.id && !['ADMIN', 'SUPER_ADMIN'].includes(req.user.role)) {
          const e = new Error(
            'Only the book owner or an administrator can confirm rental payment receipt.'
          );
          e.statusCode = 403;
          e.code = 'FORBIDDEN';
          throw e;
        }
        if (row.sharing_type !== 'RENT') {
          const e = new Error('Payment verification only applies to paid rentals.');
          e.statusCode = 400;
          throw e;
        }
        if (row.status !== 'PAYMENT_PENDING') {
          const e = new Error(`Payment cannot be verified while status is ${row.status}.`);
          e.statusCode = 409;
          throw e;
        }

        await client.query(
          `UPDATE borrowing_requests
              SET payment_verified = TRUE,
                  payment_reference = $1,
                  payment_verified_at = NOW(),
                  payment_verified_by = $2,
                  status = 'READY_FOR_PICKUP'
            WHERE id = $3`,
          [parsed.data.paymentReference, req.user.id, row.id]
        );

        const sysMessage = await insertSystemMessage(client, {
          conversationId: row.conversation_id,
          content: `PAYMENT_COMPLETED & verified by ${req.user.full_name} (Ref: ${parsed.data.paymentReference}). Status: READY_FOR_PICKUP — both parties may now confirm book handover.`,
        });

        const notification = await createNotification(client, {
          userId: row.borrower_id,
          type: 'PAYMENT_CONFIRMED',
          title: 'Payment confirmed',
          body: `Payment for "${row.book_title}" was confirmed. Ready for campus pickup!`,
          conversationId: row.conversation_id,
          requestId: row.id,
        });

        const updatedRes = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [row.id]);
        return {
          request: formatRequestRow(updatedRes.rows[0]),
          conversationId: row.conversation_id,
          sysMessage,
          notification,
          recipientId: row.borrower_id,
        };
      }, db);

      await emitWorkflowUpdate({ io: getIo(), ...outcome, requestRow: outcome.request });
      return res.status(200).json({ request: outcome.request });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/borrowing-requests/:id/confirm-handover (both owner & borrower required!)
  router.post('/:id/confirm-handover', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const outcome = await withTransaction(async (client) => {
        const resRow = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [req.params.id]);
        const row = resRow.rows[0];
        if (!row) {
          const e = new Error('Borrowing request not found.');
          e.statusCode = 404;
          throw e;
        }
        const isOwner = row.owner_id === req.user.id;
        const isBorrower = row.borrower_id === req.user.id;
        if (!isOwner && !isBorrower) {
          const e = new Error('Only participants can confirm handover.');
          e.statusCode = 403;
          throw e;
        }

        // Strict backend guard: paid rentals CANNOT proceed to pickup/handover before payment verification
        if (row.sharing_type === 'RENT' && Number(row.agreed_price) > 0 && !row.payment_verified) {
          const e = new Error(
            'Payment must be verified before confirming book pickup handover.'
          );
          e.statusCode = 409;
          e.code = 'PAYMENT_REQUIRED';
          throw e;
        }

        if (!['READY_FOR_PICKUP', 'PAYMENT_COMPLETED', 'ACCEPTED'].includes(row.status)) {
          const e = new Error(`Handover cannot be confirmed in ${row.status} status.`);
          e.statusCode = 409;
          throw e;
        }

        if (isOwner) {
          await client.query(
            `UPDATE borrowings
                SET owner_handover_confirmed = TRUE, owner_handover_confirmed_at = NOW()
              WHERE request_id = $1`,
            [row.id]
          );
        } else {
          await client.query(
            `UPDATE borrowings
                SET borrower_handover_confirmed = TRUE, borrower_handover_confirmed_at = NOW()
              WHERE request_id = $1`,
            [row.id]
          );
        }

        const bwRes = await client.query(
          'SELECT owner_handover_confirmed, borrower_handover_confirmed FROM borrowings WHERE request_id = $1',
          [row.id]
        );
        const bw = bwRes.rows[0];
        const bothConfirmed = Boolean(bw?.owner_handover_confirmed && bw?.borrower_handover_confirmed);

        if (bothConfirmed) {
          await client.query(
            'UPDATE borrowings SET borrowed_at = NOW() WHERE request_id = $1',
            [row.id]
          );
          await client.query(
            `UPDATE borrowing_requests SET status = 'BORROWED' WHERE id = $1`,
            [row.id]
          );
        }

        const otherId = isOwner ? row.borrower_id : row.owner_id;
        const sysMessage = await insertSystemMessage(client, {
          conversationId: row.conversation_id,
          content: bothConfirmed
            ? `${req.user.full_name} confirmed handover. Both parties have confirmed — status is now BORROWED.`
            : `${req.user.full_name} (${isOwner ? 'Owner' : 'Borrower'}) confirmed book handover. Waiting for the other party to confirm.`,
        });

        const notification = await createNotification(client, {
          userId: otherId,
          type: 'PICKUP_CONFIRMED',
          title: bothConfirmed ? 'Book handover complete' : 'Pickup confirmation received',
          body: bothConfirmed
            ? `"${row.book_title}" is now marked as BORROWED.`
            : `${req.user.full_name} confirmed handover for "${row.book_title}". Please confirm on your side.`,
          conversationId: row.conversation_id,
          requestId: row.id,
        });

        const updatedRes = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [row.id]);
        return {
          request: formatRequestRow(updatedRes.rows[0]),
          conversationId: row.conversation_id,
          sysMessage,
          notification,
          recipientId: otherId,
        };
      }, db);

      await emitWorkflowUpdate({ io: getIo(), ...outcome, requestRow: outcome.request });
      return res.status(200).json({ request: outcome.request });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/borrowing-requests/:id/request-return (borrower only)
  router.post('/:id/request-return', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const outcome = await withTransaction(async (client) => {
        const resRow = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [req.params.id]);
        const row = resRow.rows[0];
        if (!row) {
          const e = new Error('Borrowing request not found.');
          e.statusCode = 404;
          throw e;
        }
        if (row.borrower_id !== req.user.id) {
          const e = new Error('Only the borrower can request a book return.');
          e.statusCode = 403;
          throw e;
        }
        if (row.status !== 'BORROWED') {
          const e = new Error(`Return can only be requested when status is BORROWED.`);
          e.statusCode = 409;
          throw e;
        }

        await client.query(`UPDATE borrowing_requests SET status = 'RETURN_REQUESTED' WHERE id = $1`, [row.id]);
        await client.query(`UPDATE borrowings SET return_requested_at = NOW() WHERE request_id = $1`, [row.id]);

        const sysMessage = await insertSystemMessage(client, {
          conversationId: row.conversation_id,
          content: `${req.user.full_name} requested to return "${row.book_title}". Status: RETURN_REQUESTED.`,
        });

        const notification = await createNotification(client, {
          userId: row.owner_id,
          type: 'RETURN_REQUESTED',
          title: 'Return requested',
          body: `${req.user.full_name} is ready to return "${row.book_title}".`,
          conversationId: row.conversation_id,
          requestId: row.id,
        });

        const updatedRes = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [row.id]);
        return {
          request: formatRequestRow(updatedRes.rows[0]),
          conversationId: row.conversation_id,
          sysMessage,
          notification,
          recipientId: row.owner_id,
        };
      }, db);

      await emitWorkflowUpdate({ io: getIo(), ...outcome, requestRow: outcome.request });
      return res.status(200).json({ request: outcome.request });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/borrowing-requests/:id/confirm-return (both borrower & owner required -> COMPLETED)
  router.post('/:id/confirm-return', validateUuidParam, async (req, res, next) => {
    try {
      const parsed = confirmReturnSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid return condition.',
          code: 'VALIDATION_ERROR',
        });
      }

      const db = getDb();
      const outcome = await withTransaction(async (client) => {
        const resRow = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [req.params.id]);
        const row = resRow.rows[0];
        if (!row) {
          const e = new Error('Borrowing request not found.');
          e.statusCode = 404;
          throw e;
        }
        const isOwner = row.owner_id === req.user.id;
        const isBorrower = row.borrower_id === req.user.id;
        if (!isOwner && !isBorrower) {
          const e = new Error('Only participants can confirm return.');
          e.statusCode = 403;
          throw e;
        }
        if (!['BORROWED', 'RETURN_REQUESTED', 'RETURNED'].includes(row.status)) {
          const e = new Error(`Return cannot be confirmed in ${row.status} status.`);
          e.statusCode = 409;
          throw e;
        }

        if (isOwner) {
          await client.query(
            `UPDATE borrowings
                SET owner_return_confirmed = TRUE,
                    owner_return_confirmed_at = NOW(),
                    return_condition = COALESCE($2, return_condition)
              WHERE request_id = $1`,
            [row.id, parsed.data.returnCondition || null]
          );
        } else {
          await client.query(
            `UPDATE borrowings
                SET borrower_return_confirmed = TRUE,
                    borrower_return_confirmed_at = NOW(),
                    return_condition = COALESCE($2, return_condition)
              WHERE request_id = $1`,
            [row.id, parsed.data.returnCondition || null]
          );
        }

        const bwRes = await client.query(
          'SELECT owner_return_confirmed, borrower_return_confirmed FROM borrowings WHERE request_id = $1',
          [row.id]
        );
        const bw = bwRes.rows[0];
        const bothReturned = Boolean(bw?.owner_return_confirmed && bw?.borrower_return_confirmed);

        if (bothReturned) {
          await client.query(
            'UPDATE borrowings SET returned_at = NOW(), completed_at = NOW() WHERE request_id = $1',
            [row.id]
          );
          await client.query(
            `UPDATE borrowing_requests SET status = 'COMPLETED' WHERE id = $1`,
            [row.id]
          );
        }

        const otherId = isOwner ? row.borrower_id : row.owner_id;
        const sysMessage = await insertSystemMessage(client, {
          conversationId: row.conversation_id,
          content: bothReturned
            ? `${req.user.full_name} confirmed return. Both parties confirmed — exchange is now RETURNED & COMPLETED.`
            : `${req.user.full_name} (${isOwner ? 'Owner' : 'Borrower'}) confirmed book return. Waiting for the other party to confirm.`,
        });

        const notification = await createNotification(client, {
          userId: otherId,
          type: bothReturned ? 'COMPLETED' : 'RETURN_CONFIRMED',
          title: bothReturned ? 'Book exchange completed!' : 'Return confirmation received',
          body: bothReturned
            ? `Exchange for "${row.book_title}" is now marked COMPLETED.`
            : `${req.user.full_name} confirmed return for "${row.book_title}". Please confirm on your side.`,
          conversationId: row.conversation_id,
          requestId: row.id,
        });

        const updatedRes = await client.query(`${BASE_SELECT} WHERE br.id = $1`, [row.id]);
        return {
          request: formatRequestRow(updatedRes.rows[0]),
          conversationId: row.conversation_id,
          sysMessage,
          notification,
          recipientId: otherId,
        };
      }, db);

      await emitWorkflowUpdate({ io: getIo(), ...outcome, requestRow: outcome.request });
      return res.status(200).json({ request: outcome.request });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
