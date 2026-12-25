import express from 'express';
import {
  createRequireAuth,
  createRequireFullyVerifiedStudent,
} from '../middleware/auth.js';
import { createAuthRateLimiters } from '../middleware/rateLimit.js';
import { createBookCoverUploadMiddleware } from '../middleware/upload.js';
import { validateUploadedImage } from '../utils/fileValidation.js';
import { formatZodErrors } from '../validation/authSchemas.js';
import {
  BOOK_CONDITIONS,
  BOOK_GENRES,
  bookPayloadSchema,
  normalizeBookPayload,
} from '../validation/bookSchemas.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateUuidParam(req, res, next) {
  if (!UUID_REGEX.test(req.params.id)) {
    return res.status(400).json({
      error: 'Invalid book ID format.',
      code: 'INVALID_ID',
    });
  }
  next();
}

function toPublicBook(row) {
  return {
    id: row.id,
    title: row.title,
    genre: row.genre,
    condition: row.condition,
    sharingType: row.sharing_type,
    rentalPrice: Number(row.rental_price).toFixed(2),
    rentalDurationDays:
      row.rental_duration_days !== null && row.rental_duration_days !== undefined
        ? Number(row.rental_duration_days)
        : null,
    description: row.description || '',
    hasCoverImage: Boolean(row.cover_image),
    coverUrl: row.cover_image ? `/api/books/${row.id}/cover` : null,
    availableQuantity: Number(row.available_quantity),
    pickupLocation: row.pickup_location,
    ownerId: row.owner_id,
    ownerName: row.owner_name || undefined,
    ownerDepartment: row.owner_department || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createBookRouter({
  getDb,
  storageService,
  config,
  rateLimitEnabled = true,
}) {
  const router = express.Router();
  const requireAuth = createRequireAuth({ getDb, config });
  const requireFullyVerified = createRequireFullyVerifiedStudent(config);
  const limiters = createAuthRateLimiters({ enabled: rateLimitEnabled });
  const maxUploadBytes = config.storage?.maxUploadBytes || 5 * 1024 * 1024;
  const uploadCover = createBookCoverUploadMiddleware(maxUploadBytes);

  // Every book endpoint requires an authenticated AND fully verified (email + admin-approved) ANITS user
  router.use(requireAuth, requireFullyVerified);

  // GET /api/books/meta — Dropdown options & upload policy
  router.get('/meta', (_req, res) => {
    res.json({
      genres: BOOK_GENRES,
      conditions: BOOK_CONDITIONS,
      maxCoverBytes: maxUploadBytes,
    });
  });

  // GET /api/books/mine — Authenticated student's own book listings
  router.get('/mine', async (req, res, next) => {
    try {
      const db = getDb();
      const result = await db.query(
        `SELECT b.id, b.title, b.genre, b.condition, b.sharing_type,
                b.rental_price, b.rental_duration_days, b.description,
                b.cover_image, b.cover_mime_type, b.available_quantity,
                b.pickup_location, b.owner_id, b.created_at, b.updated_at
           FROM books b
          WHERE b.owner_id = $1
          ORDER BY b.created_at DESC`,
        [req.user.id]
      );

      return res.status(200).json({
        books: result.rows.map(toPublicBook),
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/books — Browse approved book listings across ANITS
  router.get('/', async (req, res, next) => {
    try {
      const db = getDb();
      const search = String(req.query.search || '').trim();
      const genre = String(req.query.genre || '').trim();
      const sharingType = String(req.query.sharingType || '').trim().toUpperCase();

      const conditions = [];
      const params = [];

      if (search) {
        params.push(`%${search}%`);
        const idx = params.length;
        conditions.push(
          `(LOWER(b.title) LIKE LOWER($${idx}) OR LOWER(COALESCE(b.description, '')) LIKE LOWER($${idx}))`
        );
      }

      if (genre && BOOK_GENRES.includes(genre)) {
        params.push(genre);
        conditions.push(`b.genre = $${params.length}`);
      }

      if (sharingType === 'FREE' || sharingType === 'RENT') {
        params.push(sharingType);
        conditions.push(`b.sharing_type = $${params.length}`);
      }

      const whereClause =
        conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const result = await db.query(
        `SELECT b.id, b.title, b.genre, b.condition, b.sharing_type,
                b.rental_price, b.rental_duration_days, b.description,
                b.cover_image, b.cover_mime_type, b.available_quantity,
                b.pickup_location, b.owner_id, b.created_at, b.updated_at,
                u.full_name AS owner_name, u.department AS owner_department
           FROM books b
           JOIN users u ON u.id = b.owner_id
           ${whereClause}
          ORDER BY b.created_at DESC
          LIMIT 100`,
        params
      );

      return res.status(200).json({
        books: result.rows.map(toPublicBook),
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/books/:id/cover — Authenticated cover image stream
  router.get('/:id/cover', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const result = await db.query(
        'SELECT cover_image, cover_mime_type FROM books WHERE id = $1',
        [req.params.id]
      );
      const row = result.rows[0];
      if (!row || !row.cover_image) {
        return res.status(404).json({
          error: 'Cover image not found.',
          code: 'COVER_NOT_FOUND',
        });
      }

      const buffer = await storageService.readBuffer(row.cover_image, 'books');
      res.setHeader('Content-Type', row.cover_mime_type || 'image/jpeg');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.send(buffer);
    } catch (err) {
      if (err.code === 'ENOENT') {
        return res.status(404).json({
          error: 'Cover image file is unavailable.',
          code: 'COVER_MISSING',
        });
      }
      next(err);
    }
  });

  // GET /api/books/:id — Single book detail
  router.get('/:id', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const result = await db.query(
        `SELECT b.id, b.title, b.genre, b.condition, b.sharing_type,
                b.rental_price, b.rental_duration_days, b.description,
                b.cover_image, b.cover_mime_type, b.available_quantity,
                b.pickup_location, b.owner_id, b.created_at, b.updated_at,
                u.full_name AS owner_name, u.department AS owner_department
           FROM books b
           JOIN users u ON u.id = b.owner_id
          WHERE b.id = $1`,
        [req.params.id]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({
          error: 'Book listing not found.',
          code: 'NOT_FOUND',
        });
      }

      return res.status(200).json({
        book: toPublicBook(result.rows[0]),
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/books — Create a new book listing (owner_id ALWAYS from req.user.id)
  router.post(
    '/',
    limiters.uploadLimiter,
    uploadCover,
    async (req, res, next) => {
      let savedCoverKey = null;
      try {
        // Explicit field picking ignores any forged owner_id / ownerId from client body
        const parsed = bookPayloadSchema.safeParse({
          title: req.body?.title,
          genre: req.body?.genre,
          condition: req.body?.condition,
          sharingType: req.body?.sharingType,
          rentalPrice: req.body?.rentalPrice,
          rentalDurationDays: req.body?.rentalDurationDays,
          description: req.body?.description,
          availableQuantity: req.body?.availableQuantity,
          pickupLocation: req.body?.pickupLocation,
        });

        if (!parsed.success) {
          return res.status(400).json({
            ...formatZodErrors(parsed.error),
            code: 'VALIDATION_ERROR',
          });
        }

        const data = normalizeBookPayload(parsed.data);

        let coverMimeType = null;
        if (req.file) {
          const validation = validateUploadedImage(req.file, maxUploadBytes);
          if (!validation.valid) {
            return res
              .status(validation.code === 'FILE_TOO_LARGE' ? 413 : 400)
              .json({
                error: validation.error,
                code: validation.code || 'INVALID_COVER_IMAGE',
                fieldErrors: { coverImage: validation.error },
              });
          }

          if (!storageService.isConfigured()) {
            return res.status(503).json({
              error: 'Image storage is not configured.',
              code: 'STORAGE_NOT_CONFIGURED',
            });
          }

          const saved = await storageService.save({
            buffer: req.file.buffer,
            extension: validation.extension,
            mimeType: validation.mimeType,
            folder: 'books',
          });
          savedCoverKey = saved.storageKey;
          coverMimeType = validation.mimeType;
        }

        const db = getDb();
        const insertRes = await db.query(
          `INSERT INTO books (
             title, genre, condition, sharing_type,
             rental_price, rental_duration_days, description,
             cover_image, cover_mime_type, available_quantity,
             pickup_location, owner_id
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING id, title, genre, condition, sharing_type,
                     rental_price, rental_duration_days, description,
                     cover_image, cover_mime_type, available_quantity,
                     pickup_location, owner_id, created_at, updated_at`,
          [
            data.title,
            data.genre,
            data.condition,
            data.sharingType,
            data.rentalPrice,
            data.rentalDurationDays,
            data.description,
            savedCoverKey,
            coverMimeType,
            data.availableQuantity,
            data.pickupLocation,
            req.user.id, // ALWAYS derived from authenticated user
          ]
        );

        return res.status(201).json({
          message:
            data.sharingType === 'FREE'
              ? 'Book listed successfully for free borrowing.'
              : 'Book listed successfully for rental.',
          book: toPublicBook(insertRes.rows[0]),
        });
      } catch (err) {
        if (savedCoverKey) {
          await storageService.delete(savedCoverKey, 'books');
        }
        next(err);
      }
    }
  );

  // PUT /api/books/:id — Edit own book listing strictly
  router.put(
    '/:id',
    validateUuidParam,
    limiters.uploadLimiter,
    uploadCover,
    async (req, res, next) => {
      let savedCoverKey = null;
      try {
        const db = getDb();
        const existingRes = await db.query(
          'SELECT id, owner_id, cover_image, cover_mime_type FROM books WHERE id = $1',
          [req.params.id]
        );

        const existing = existingRes.rows[0];
        if (!existing) {
          return res.status(404).json({
            error: 'Book listing not found.',
            code: 'NOT_FOUND',
          });
        }

        if (existing.owner_id !== req.user.id) {
          return res.status(403).json({
            error: 'You can only edit your own book listings.',
            code: 'FORBIDDEN',
          });
        }

        const parsed = bookPayloadSchema.safeParse({
          title: req.body?.title,
          genre: req.body?.genre,
          condition: req.body?.condition,
          sharingType: req.body?.sharingType,
          rentalPrice: req.body?.rentalPrice,
          rentalDurationDays: req.body?.rentalDurationDays,
          description: req.body?.description,
          availableQuantity: req.body?.availableQuantity,
          pickupLocation: req.body?.pickupLocation,
        });

        if (!parsed.success) {
          return res.status(400).json({
            ...formatZodErrors(parsed.error),
            code: 'VALIDATION_ERROR',
          });
        }

        const data = normalizeBookPayload(parsed.data);

        let nextCoverKey = existing.cover_image;
        let nextCoverMime = existing.cover_mime_type;
        let oldCoverToDelete = null;
        const removeCover = ['true', '1'].includes(String(req.body?.removeCover || '').toLowerCase());

        if (req.file) {
          const validation = validateUploadedImage(req.file, maxUploadBytes);
          if (!validation.valid) {
            return res
              .status(validation.code === 'FILE_TOO_LARGE' ? 413 : 400)
              .json({
                error: validation.error,
                code: validation.code || 'INVALID_COVER_IMAGE',
                fieldErrors: { coverImage: validation.error },
              });
          }

          const saved = await storageService.save({
            buffer: req.file.buffer,
            extension: validation.extension,
            mimeType: validation.mimeType,
            folder: 'books',
          });
          savedCoverKey = saved.storageKey;
          oldCoverToDelete = existing.cover_image;
          nextCoverKey = savedCoverKey;
          nextCoverMime = validation.mimeType;
        } else if (removeCover && existing.cover_image) {
          oldCoverToDelete = existing.cover_image;
          nextCoverKey = null;
          nextCoverMime = null;
        }

        const updateRes = await db.query(
          `UPDATE books
              SET title = $1,
                  genre = $2,
                  condition = $3,
                  sharing_type = $4,
                  rental_price = $5,
                  rental_duration_days = $6,
                  description = $7,
                  cover_image = $8,
                  cover_mime_type = $9,
                  available_quantity = $10,
                  pickup_location = $11
            WHERE id = $12 AND owner_id = $13
            RETURNING id, title, genre, condition, sharing_type,
                      rental_price, rental_duration_days, description,
                      cover_image, cover_mime_type, available_quantity,
                      pickup_location, owner_id, created_at, updated_at`,
          [
            data.title,
            data.genre,
            data.condition,
            data.sharingType,
            data.rentalPrice,
            data.rentalDurationDays,
            data.description,
            nextCoverKey,
            nextCoverMime,
            data.availableQuantity,
            data.pickupLocation,
            req.params.id,
            req.user.id,
          ]
        );

        if (oldCoverToDelete) {
          await storageService.delete(oldCoverToDelete, 'books');
        }

        return res.status(200).json({
          message: 'Book listing updated successfully.',
          book: toPublicBook(updateRes.rows[0]),
        });
      } catch (err) {
        if (savedCoverKey) {
          await storageService.delete(savedCoverKey, 'books');
        }
        next(err);
      }
    }
  );

  // DELETE /api/books/:id — Delete own book listing strictly
  router.delete('/:id', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const existingRes = await db.query(
        'SELECT id, owner_id, cover_image FROM books WHERE id = $1',
        [req.params.id]
      );

      const existing = existingRes.rows[0];
      if (!existing) {
        return res.status(404).json({
          error: 'Book listing not found.',
          code: 'NOT_FOUND',
        });
      }

      if (existing.owner_id !== req.user.id) {
        return res.status(403).json({
          error: 'You can only delete your own book listings.',
          code: 'FORBIDDEN',
        });
      }

      await db.query('DELETE FROM books WHERE id = $1 AND owner_id = $2', [
        req.params.id,
        req.user.id,
      ]);

      if (existing.cover_image) {
        await storageService.delete(existing.cover_image, 'books');
      }

      return res.status(200).json({
        message: 'Book listing deleted successfully.',
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
