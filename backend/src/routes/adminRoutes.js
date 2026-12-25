import express from 'express';
import { z } from 'zod';
import { withTransaction } from '../db/pool.js';
import { createRequireAuth, requireRole } from '../middleware/auth.js';
import { createAuthRateLimiters } from '../middleware/rateLimit.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_STATUS_FILTERS = new Set([
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'RESUBMISSION_REQUIRED',
]);

const approveSchema = z.object({
  notes: z.string().trim().max(1000).optional(),
});

const reasonSchema = z.object({
  reason: z
    .string({ required_error: 'A clear reason is required for this decision.' })
    .trim()
    .min(5, 'Reason must be at least 5 characters.')
    .max(1000, 'Reason must be at most 1000 characters.'),
  notes: z.string().trim().max(1000).optional(),
});

function validateUuidParam(req, res, next) {
  if (!UUID_REGEX.test(req.params.id)) {
    return res.status(400).json({
      error: 'Invalid verification ID format.',
      code: 'INVALID_ID',
    });
  }
  next();
}

function toAdminVerificationItem(row) {
  return {
    id: row.id,
    userId: row.user_id,
    fullName: row.full_name,
    email: row.email,
    department: row.department,
    admissionYear: Number(row.admission_year),
    collegeName: row.college_name,
    emailVerified: Boolean(row.email_verified),
    studentIdNumber: row.student_id_number,
    verificationStatus: row.verification_status,
    rejectionReason: row.rejection_reason || null,
    adminNotes: row.admin_notes || null,
    documentOriginalName: row.document_original_name,
    documentMimeType: row.document_mime_type,
    documentSizeBytes: Number(row.document_size_bytes),
    hasSupportingDocument: Boolean(row.supporting_document_storage_key),
    supportingDocumentOriginalName: row.supporting_document_original_name || null,
    supportingDocumentMimeType: row.supporting_document_mime_type || null,
    consentAcceptedAt: row.consent_accepted_at,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by || null,
    reviewerName: row.reviewer_name || null,
    updatedAt: row.updated_at,
  };
}

export function createAdminRouter({
  getDb,
  storageService,
  config,
  rateLimitEnabled = true,
}) {
  const router = express.Router();
  const requireAuth = createRequireAuth({ getDb, config });
  const limiters = createAuthRateLimiters({ enabled: rateLimitEnabled });

  // Strict RBAC: ONLY authenticated ADMIN or SUPER_ADMIN accounts can access any route below
  router.use(requireAuth, requireRole('ADMIN', 'SUPER_ADMIN'), limiters.adminLimiter);

  // --------------------------------------------------------------------------
  // GET /api/admin/verifications — Overview stats + searchable/filterable list
  // --------------------------------------------------------------------------
  router.get('/verifications', async (req, res, next) => {
    try {
      const db = getDb();
      const rawStatus = String(req.query.status || '').trim().toUpperCase();
      const statusFilter = ALLOWED_STATUS_FILTERS.has(rawStatus) ? rawStatus : null;
      const search = String(req.query.search || '').trim();
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
      const offset = (page - 1) * limit;

      // Aggregate dashboard metrics
      const studentStatsRes = await db.query(`
        SELECT
          COUNT(*) AS total_students,
          COALESCE(SUM(CASE WHEN email_verified = TRUE THEN 1 ELSE 0 END), 0) AS email_verified_students
        FROM users
        WHERE role = 'STUDENT'
      `);

      const verStatsRes = await db.query(`
        SELECT
          COALESCE(SUM(CASE WHEN verification_status = 'UNDER_REVIEW' THEN 1 ELSE 0 END), 0) AS pending_verifications,
          COALESCE(SUM(CASE WHEN verification_status = 'APPROVED' THEN 1 ELSE 0 END), 0) AS approved_students,
          COALESCE(SUM(CASE WHEN verification_status = 'REJECTED' THEN 1 ELSE 0 END), 0) AS rejected_applications,
          COALESCE(SUM(CASE WHEN verification_status = 'RESUBMISSION_REQUIRED' THEN 1 ELSE 0 END), 0) AS resubmission_required
        FROM student_verifications
      `);

      const conditions = [];
      const params = [];

      if (statusFilter) {
        params.push(statusFilter);
        conditions.push(`sv.verification_status = $${params.length}`);
      }

      if (search) {
        params.push(`%${search}%`);
        const idx = params.length;
        conditions.push(
          `(LOWER(u.full_name) LIKE LOWER($${idx}) OR LOWER(u.email) LIKE LOWER($${idx}) OR LOWER(sv.student_id_number) LIKE LOWER($${idx}))`
        );
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const countRes = await db.query(
        `SELECT COUNT(*) AS total
           FROM student_verifications sv
           JOIN users u ON u.id = sv.user_id
           ${whereClause}`,
        params
      );

      const listParams = [...params, limit, offset];
      const listRes = await db.query(
        `SELECT sv.id, sv.user_id, u.full_name, u.email, u.department,
                u.admission_year, u.college_name, u.email_verified,
                sv.student_id_number, sv.verification_status,
                sv.rejection_reason, sv.admin_notes,
                sv.document_original_name, sv.document_mime_type,
                sv.document_size_bytes, sv.supporting_document_storage_key,
                sv.supporting_document_original_name, sv.supporting_document_mime_type,
                sv.consent_accepted_at, sv.submitted_at, sv.reviewed_at,
                sv.reviewed_by, r.full_name AS reviewer_name, sv.updated_at
           FROM student_verifications sv
           JOIN users u ON u.id = sv.user_id
           LEFT JOIN users r ON r.id = sv.reviewed_by
           ${whereClause}
           ORDER BY sv.submitted_at DESC
           LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      );

      const sStats = studentStatsRes.rows[0] || {};
      const vStats = verStatsRes.rows[0] || {};

      return res.status(200).json({
        stats: {
          totalStudents: Number(sStats.total_students || 0),
          emailVerifiedStudents: Number(sStats.email_verified_students || 0),
          pendingVerifications: Number(vStats.pending_verifications || 0),
          approvedStudents: Number(vStats.approved_students || 0),
          rejectedApplications: Number(vStats.rejected_applications || 0),
          resubmissionRequired: Number(vStats.resubmission_required || 0),
        },
        verifications: listRes.rows.map(toAdminVerificationItem),
        pagination: {
          page,
          limit,
          total: Number(countRes.rows[0]?.total || 0),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // --------------------------------------------------------------------------
  // GET /api/admin/verifications/:id — Single application + audit history
  // --------------------------------------------------------------------------
  router.get('/verifications/:id', validateUuidParam, async (req, res, next) => {
    try {
      const db = getDb();
      const result = await db.query(
        `SELECT sv.id, sv.user_id, u.full_name, u.email, u.department,
                u.admission_year, u.college_name, u.email_verified,
                sv.student_id_number, sv.verification_status,
                sv.rejection_reason, sv.admin_notes,
                sv.document_original_name, sv.document_mime_type,
                sv.document_size_bytes, sv.supporting_document_storage_key,
                sv.supporting_document_original_name, sv.supporting_document_mime_type,
                sv.consent_accepted_at, sv.submitted_at, sv.reviewed_at,
                sv.reviewed_by, r.full_name AS reviewer_name, sv.updated_at
           FROM student_verifications sv
           JOIN users u ON u.id = sv.user_id
           LEFT JOIN users r ON r.id = sv.reviewed_by
          WHERE sv.id = $1`,
        [req.params.id]
      );

      const row = result.rows[0];
      if (!row) {
        return res.status(404).json({
          error: 'Verification application not found.',
          code: 'NOT_FOUND',
        });
      }

      const logsRes = await db.query(
        `SELECT l.id, l.verification_id, l.admin_id, a.full_name AS admin_name,
                a.email AS admin_email, l.previous_status, l.new_status,
                l.action, l.reason, l.internal_notes, l.created_at
           FROM verification_audit_logs l
           LEFT JOIN users a ON a.id = l.admin_id
          WHERE l.verification_id = $1
          ORDER BY l.created_at DESC
          LIMIT 50`,
        [req.params.id]
      );

      return res.status(200).json({
        verification: toAdminVerificationItem(row),
        auditLogs: logsRes.rows.map((l) => ({
          id: l.id,
          verificationId: l.verification_id,
          adminId: l.admin_id,
          adminName: l.admin_name || 'System / Student',
          adminEmail: l.admin_email || null,
          previousStatus: l.previous_status,
          newStatus: l.new_status,
          action: l.action,
          reason: l.reason,
          internalNotes: l.internal_notes,
          createdAt: l.created_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // --------------------------------------------------------------------------
  // GET /api/admin/verifications/:id/document — Authenticated private preview
  // --------------------------------------------------------------------------
  router.get('/verifications/:id/document', validateUuidParam, async (req, res, next) => {
    try {
      const kind = req.query.kind === 'supporting' ? 'supporting' : 'primary';
      const db = getDb();
      const result = await db.query(
        `SELECT id, verification_status, document_storage_key,
                document_original_name, document_mime_type,
                supporting_document_storage_key, supporting_document_original_name,
                supporting_document_mime_type
           FROM student_verifications
          WHERE id = $1`,
        [req.params.id]
      );

      const row = result.rows[0];
      if (!row) {
        return res.status(404).json({
          error: 'Verification application not found.',
          code: 'NOT_FOUND',
        });
      }

      const storageKey =
        kind === 'supporting'
          ? row.supporting_document_storage_key
          : row.document_storage_key;
      const mimeType =
        kind === 'supporting'
          ? row.supporting_document_mime_type
          : row.document_mime_type;
      const originalName =
        kind === 'supporting'
          ? row.supporting_document_original_name
          : row.document_original_name;

      if (!storageKey) {
        return res.status(404).json({
          error: 'Requested document is not attached to this application.',
          code: 'DOCUMENT_NOT_FOUND',
        });
      }

      const buffer = await storageService.readBuffer(storageKey);

      // Record access in audit log
      await db
        .query(
          `INSERT INTO verification_audit_logs (
             verification_id, admin_id, previous_status, new_status, action, reason
           )
           VALUES ($1, $2, $3, $3, 'DOCUMENT_VIEWED', $4)`,
          [
            row.id,
            req.user.id,
            row.verification_status,
            `Admin previewed ${kind} verification document.`,
          ]
        )
        .catch(() => {});

      // Allow the configured BookBridge frontend origin(s) to embed private PDFs/images
      // inline in the authenticated Admin Dashboard instead of Helmet blocking them
      // with X-Frame-Options: SAMEORIGIN / frame-ancestors 'self'.
      const allowedFrameOrigins = String(config.frontendOrigin || '')
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => /^https?:\/\//i.test(origin));
      const frameAncestors = ["'self'", ...allowedFrameOrigins].join(' ');
      res.removeHeader('X-Frame-Options');
      res.setHeader('Content-Security-Policy', `frame-ancestors ${frameAncestors}`);

      res.setHeader('Content-Type', mimeType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${encodeURIComponent(originalName || 'document')}"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.send(buffer);
    } catch (err) {
      if (err.code === 'ENOENT') {
        return res.status(404).json({
          error: 'Document file could not be located in private storage.',
          code: 'DOCUMENT_MISSING',
        });
      }
      next(err);
    }
  });

  // --------------------------------------------------------------------------
  // Shared admin decision handler
  // --------------------------------------------------------------------------
  async function applyDecision({
    req,
    res,
    next,
    newStatus,
    action,
    reason,
    notes,
  }) {
    try {
      const db = getDb();
      const updated = await withTransaction(async (client) => {
        const currentRes = await client.query(
          `SELECT id, verification_status, admin_notes
             FROM student_verifications
            WHERE id = $1
            FOR UPDATE`,
          [req.params.id]
        );

        const current = currentRes.rows[0];
        if (!current) {
          const notFound = new Error('Verification application not found.');
          notFound.statusCode = 404;
          notFound.code = 'NOT_FOUND';
          throw notFound;
        }

        const nextRejectionReason =
          newStatus === 'APPROVED' ? null : reason || null;
        const nextAdminNotes =
          notes !== undefined && notes !== '' ? notes : current.admin_notes;

        const updateRes = await client.query(
          `UPDATE student_verifications
              SET verification_status = $1,
                  rejection_reason = $2,
                  admin_notes = $3,
                  reviewed_at = NOW(),
                  reviewed_by = $4
            WHERE id = $5
            RETURNING id, user_id, verification_status, rejection_reason, admin_notes,
                      reviewed_at, reviewed_by, updated_at`,
          [newStatus, nextRejectionReason, nextAdminNotes, req.user.id, current.id]
        );

        // Guarantee student's account_status is ACTIVE upon approval (without overriding SUSPENDED)
        if (newStatus === 'APPROVED') {
          await client.query(
            `UPDATE users
                SET account_status = 'ACTIVE'
              WHERE id = $1 AND account_status = 'PENDING'`,
            [updateRes.rows[0].user_id]
          );
        }

        await client.query(
          `INSERT INTO verification_audit_logs (
             verification_id, admin_id, previous_status, new_status,
             action, reason, internal_notes
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            current.id,
            req.user.id,
            current.verification_status,
            newStatus,
            action,
            reason || (newStatus === 'APPROVED' ? 'Manual ID verification approved.' : null),
            notes || null,
          ]
        );

        return updateRes.rows[0];
      }, db);

      return res.status(200).json({
        message:
          newStatus === 'APPROVED'
            ? 'Student verification approved.'
            : newStatus === 'REJECTED'
              ? 'Student verification rejected.'
              : 'Resubmission requested from student.',
        verification: {
          id: updated.id,
          verificationStatus: updated.verification_status,
          rejectionReason: updated.rejection_reason,
          adminNotes: updated.admin_notes,
          reviewedAt: updated.reviewed_at,
          reviewedBy: updated.reviewed_by,
          updatedAt: updated.updated_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  // PUT /api/admin/verifications/:id/approve
  router.put('/verifications/:id/approve', validateUuidParam, async (req, res, next) => {
    const parsed = approveSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid approval payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    return applyDecision({
      req,
      res,
      next,
      newStatus: 'APPROVED',
      action: 'APPROVED',
      reason: null,
      notes: parsed.data.notes,
    });
  });

  // PUT /api/admin/verifications/:id/reject
  router.put('/verifications/:id/reject', validateUuidParam, async (req, res, next) => {
    const parsed = reasonSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'A rejection reason is required.',
        code: 'VALIDATION_ERROR',
      });
    }

    return applyDecision({
      req,
      res,
      next,
      newStatus: 'REJECTED',
      action: 'REJECTED',
      reason: parsed.data.reason,
      notes: parsed.data.notes,
    });
  });

  // PUT /api/admin/verifications/:id/request-resubmission
  router.put(
    '/verifications/:id/request-resubmission',
    validateUuidParam,
    async (req, res, next) => {
      const parsed = reasonSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error:
            parsed.error.issues[0]?.message ||
            'A resubmission reason is required.',
          code: 'VALIDATION_ERROR',
        });
      }

      return applyDecision({
        req,
        res,
        next,
        newStatus: 'RESUBMISSION_REQUIRED',
        action: 'RESUBMISSION_REQUESTED',
        reason: parsed.data.reason,
        notes: parsed.data.notes,
      });
    }
  );

  // --------------------------------------------------------------------------
  // GET /api/admin/verification-audit-logs
  // --------------------------------------------------------------------------
  router.get('/verification-audit-logs', async (req, res, next) => {
    try {
      const db = getDb();
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
      const offset = (page - 1) * limit;
      const actionFilter = String(req.query.action || '').trim().toUpperCase();

      const params = [];
      let whereClause = '';
      if (actionFilter) {
        params.push(actionFilter);
        whereClause = `WHERE l.action = $${params.length}`;
      }

      const countRes = await db.query(
        `SELECT COUNT(*) AS total FROM verification_audit_logs l ${whereClause}`,
        params
      );

      const logParams = [...params, limit, offset];
      const result = await db.query(
        `SELECT l.id, l.verification_id, l.admin_id,
                a.full_name AS admin_name, a.email AS admin_email,
                u.full_name AS student_name, u.email AS student_email,
                sv.student_id_number,
                l.previous_status, l.new_status, l.action,
                l.reason, l.internal_notes, l.created_at
           FROM verification_audit_logs l
           JOIN student_verifications sv ON sv.id = l.verification_id
           JOIN users u ON u.id = sv.user_id
           LEFT JOIN users a ON a.id = l.admin_id
           ${whereClause}
           ORDER BY l.created_at DESC
           LIMIT $${logParams.length - 1} OFFSET $${logParams.length}`,
        logParams
      );

      return res.status(200).json({
        logs: result.rows.map((l) => ({
          id: l.id,
          verificationId: l.verification_id,
          adminId: l.admin_id,
          adminName: l.admin_name || 'Student / System',
          adminEmail: l.admin_email || null,
          studentName: l.student_name,
          studentEmail: l.student_email,
          studentIdNumber: l.student_id_number,
          previousStatus: l.previous_status,
          newStatus: l.new_status,
          action: l.action,
          reason: l.reason,
          internalNotes: l.internal_notes,
          createdAt: l.created_at,
        })),
        pagination: {
          page,
          limit,
          total: Number(countRes.rows[0]?.total || 0),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
