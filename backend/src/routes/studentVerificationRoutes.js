import express from 'express';
import { z } from 'zod';
import { withTransaction } from '../db/pool.js';
import { createRequireAuth, requireRole } from '../middleware/auth.js';
import { createAuthRateLimiters } from '../middleware/rateLimit.js';
import { createDocumentUploadMiddleware } from '../middleware/upload.js';
import {
  normalizeStudentId,
  validateUploadedDocument,
} from '../utils/fileValidation.js';

const studentIdSchema = z
  .string({ required_error: 'Student ID number is required.' })
  .trim()
  .min(3, 'Student ID number must be at least 3 characters.')
  .max(64, 'Student ID number must be at most 64 characters.')
  .regex(
    /^[A-Za-z0-9\s/-]+$/,
    'Student ID number may contain only letters, numbers, spaces, hyphens, and slashes.'
  );

function toStudentVerificationResponse(row) {
  if (!row) {
    return {
      submitted: false,
      verificationStatus: 'NOT_SUBMITTED',
      message: 'Please submit your ANITS student ID card to complete verification.',
    };
  }

  const messages = {
    UNDER_REVIEW: 'Your student ID is currently being reviewed.',
    APPROVED: 'Your ANITS student account has been verified successfully.',
    REJECTED: 'Your student ID verification was rejected.',
    RESUBMISSION_REQUIRED:
      'Additional review is required. Please upload a replacement student ID document.',
  };

  return {
    submitted: true,
    id: row.id,
    studentIdNumber: row.student_id_number,
    verificationStatus: row.verification_status,
    message: messages[row.verification_status] || 'Verification status updated.',
    rejectionReason: row.rejection_reason || null,
    documentOriginalName: row.document_original_name,
    documentMimeType: row.document_mime_type,
    documentSizeBytes: Number(row.document_size_bytes),
    hasSupportingDocument: Boolean(row.supporting_document_storage_key),
    supportingDocumentOriginalName: row.supporting_document_original_name || null,
    supportingDocumentMimeType: row.supporting_document_mime_type || null,
    consentAcceptedAt: row.consent_accepted_at,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    updatedAt: row.updated_at,
    // NOTE: Never expose private storage keys or public document URLs in JSON responses.
  };
}

export function createStudentVerificationRouter({
  getDb,
  storageService,
  config,
  rateLimitEnabled = true,
}) {
  const router = express.Router();
  const requireAuth = createRequireAuth({ getDb, config });
  const limiters = createAuthRateLimiters({ enabled: rateLimitEnabled });
  const maxUploadBytes = config.storage?.maxUploadBytes || 5 * 1024 * 1024;
  const uploadDocs = createDocumentUploadMiddleware(maxUploadBytes);

  // All routes require an authenticated, email-verified student session
  router.use(requireAuth, requireRole('STUDENT'));

  // --------------------------------------------------------------------------
  // GET /api/student-verification/status
  // --------------------------------------------------------------------------
  router.get('/status', async (req, res, next) => {
    try {
      const db = getDb();
      const result = await db.query(
        `SELECT id, user_id, student_id_number, document_original_name,
                document_mime_type, document_size_bytes,
                supporting_document_storage_key, supporting_document_original_name,
                supporting_document_mime_type, verification_status,
                rejection_reason, consent_accepted_at, submitted_at,
                reviewed_at, updated_at
           FROM student_verifications
          WHERE user_id = $1`,
        [req.user.id]
      );

      return res.status(200).json({
        verification: toStudentVerificationResponse(result.rows[0]),
      });
    } catch (err) {
      next(err);
    }
  });

  // --------------------------------------------------------------------------
  // GET /api/student-verification/document (Owner-only private preview)
  // --------------------------------------------------------------------------
  router.get('/document', async (req, res, next) => {
    try {
      const kind = req.query.kind === 'supporting' ? 'supporting' : 'primary';
      const db = getDb();
      const result = await db.query(
        `SELECT document_storage_key, document_original_name, document_mime_type,
                supporting_document_storage_key, supporting_document_original_name,
                supporting_document_mime_type
           FROM student_verifications
          WHERE user_id = $1`,
        [req.user.id]
      );

      const row = result.rows[0];
      if (!row) {
        return res.status(404).json({
          error: 'No verification document found.',
          code: 'DOCUMENT_NOT_FOUND',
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
          error: 'Requested document not available.',
          code: 'DOCUMENT_NOT_FOUND',
        });
      }

      const buffer = await storageService.readBuffer(storageKey);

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
  // POST /api/student-verification/submit
  // --------------------------------------------------------------------------
  router.post(
    '/submit',
    limiters.uploadLimiter,
    uploadDocs,
    async (req, res, next) => {
      const savedKeys = [];
      try {
        const consentRaw = String(req.body?.consentAccepted || '').toLowerCase();
        if (!['true', '1', 'yes', 'on'].includes(consentRaw)) {
          return res.status(400).json({
            error:
              'You must consent to the private storage and manual review of your student ID for verification.',
            code: 'CONSENT_REQUIRED',
          });
        }

        const idParsed = studentIdSchema.safeParse(req.body?.studentIdNumber);
        if (!idParsed.success) {
          return res.status(400).json({
            error: idParsed.error.issues[0]?.message || 'Invalid student ID number.',
            code: 'VALIDATION_ERROR',
            fieldErrors: {
              studentIdNumber: idParsed.error.issues[0]?.message,
            },
          });
        }

        const studentIdNumber = idParsed.data;
        const studentIdNormalized = normalizeStudentId(studentIdNumber);
        if (studentIdNormalized.length < 3) {
          return res.status(400).json({
            error: 'Student ID number must contain at least 3 alphanumeric characters.',
            code: 'VALIDATION_ERROR',
          });
        }

        const primaryFile = req.files?.idDocument?.[0];
        const primaryValidation = validateUploadedDocument(
          primaryFile,
          config.storage.maxUploadBytes
        );
        if (!primaryValidation.valid) {
          return res.status(primaryValidation.code === 'FILE_TOO_LARGE' ? 413 : 400).json({
            error: primaryValidation.error,
            code: primaryValidation.code || 'INVALID_DOCUMENT',
          });
        }

        const supportingFile = req.files?.supportingDocument?.[0] || null;
        let supportingValidation = null;
        if (supportingFile) {
          supportingValidation = validateUploadedDocument(
            supportingFile,
            config.storage.maxUploadBytes
          );
          if (!supportingValidation.valid) {
            return res
              .status(supportingValidation.code === 'FILE_TOO_LARGE' ? 413 : 400)
              .json({
                error: supportingValidation.error,
                code: supportingValidation.code || 'INVALID_SUPPORTING_DOCUMENT',
              });
          }
        }

        if (!storageService.isConfigured()) {
          return res.status(503).json({
            error: 'Private document storage is not configured.',
            code: 'STORAGE_NOT_CONFIGURED',
          });
        }

        const db = getDb();

        // Pre-check existing record and duplicate student ID BEFORE writing files
        const existingUserVer = await db.query(
          'SELECT id, verification_status FROM student_verifications WHERE user_id = $1',
          [req.user.id]
        );
        if (existingUserVer.rowCount > 0) {
          const currentStatus = existingUserVer.rows[0].verification_status;
          return res.status(409).json({
            error:
              currentStatus === 'APPROVED'
                ? 'Your student identity is already approved and cannot be modified.'
                : currentStatus === 'RESUBMISSION_REQUIRED'
                  ? 'Please use the resubmission endpoint to upload a replacement document.'
                  : 'A verification application has already been submitted for this account.',
            code: 'VERIFICATION_ALREADY_SUBMITTED',
            verificationStatus: currentStatus,
          });
        }

        const duplicateId = await db.query(
          'SELECT id FROM student_verifications WHERE student_id_normalized = $1',
          [studentIdNormalized]
        );
        if (duplicateId.rowCount > 0) {
          return res.status(409).json({
            error:
              'This student ID number has already been registered with another account.',
            code: 'DUPLICATE_STUDENT_ID',
          });
        }

        // Persist validated documents into private storage
        const savedPrimary = await storageService.save({
          buffer: primaryFile.buffer,
          extension: primaryValidation.extension,
          mimeType: primaryValidation.mimeType,
        });
        savedKeys.push(savedPrimary.storageKey);

        let savedSupporting = null;
        if (supportingFile && supportingValidation) {
          savedSupporting = await storageService.save({
            buffer: supportingFile.buffer,
            extension: supportingValidation.extension,
            mimeType: supportingValidation.mimeType,
          });
          savedKeys.push(savedSupporting.storageKey);
        }

        let createdRow;
        try {
          createdRow = await withTransaction(async (client) => {
            const insertRes = await client.query(
              `INSERT INTO student_verifications (
                 user_id, student_id_number, student_id_normalized,
                 document_storage_key, document_original_name,
                 document_mime_type, document_size_bytes,
                 supporting_document_storage_key, supporting_document_original_name,
                 supporting_document_mime_type, supporting_document_size_bytes,
                 verification_status, consent_accepted, consent_accepted_at, submitted_at
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'UNDER_REVIEW', TRUE, NOW(), NOW())
               RETURNING id, user_id, student_id_number, document_original_name,
                         document_mime_type, document_size_bytes,
                         supporting_document_storage_key, supporting_document_original_name,
                         supporting_document_mime_type, verification_status,
                         rejection_reason, consent_accepted_at, submitted_at,
                         reviewed_at, updated_at`,
              [
                req.user.id,
                studentIdNumber,
                studentIdNormalized,
                savedPrimary.storageKey,
                primaryValidation.safeOriginalName,
                primaryValidation.mimeType,
                primaryValidation.sizeBytes,
                savedSupporting?.storageKey || null,
                supportingValidation?.safeOriginalName || null,
                supportingValidation?.mimeType || null,
                supportingValidation?.sizeBytes || null,
              ]
            );

            const row = insertRes.rows[0];

            await client.query(
              'UPDATE users SET privacy_consent_at = NOW() WHERE id = $1',
              [req.user.id]
            );

            await client.query(
              `INSERT INTO verification_audit_logs (
                 verification_id, admin_id, previous_status, new_status, action, reason
               )
               VALUES ($1, NULL, NULL, 'UNDER_REVIEW', 'SUBMITTED', $2)`,
              [row.id, 'Student submitted ANITS ID card for manual verification.']
            );

            return row;
          }, db);
        } catch (dbErr) {
          // Clean up uploaded files on transaction failure / unique race condition
          for (const key of savedKeys) {
            await storageService.delete(key);
          }
          if (dbErr.code === '23505') {
            return res.status(409).json({
              error:
                'This student ID number or account already has a verification record.',
              code: 'DUPLICATE_STUDENT_ID',
            });
          }
          throw dbErr;
        }

        return res.status(201).json({
          message:
            'Student ID submitted successfully. Your student ID is currently being reviewed by an administrator.',
          verification: toStudentVerificationResponse(createdRow),
        });
      } catch (err) {
        for (const key of savedKeys) {
          await storageService.delete(key);
        }
        next(err);
      }
    }
  );

  // --------------------------------------------------------------------------
  // POST /api/student-verification/resubmit
  // Only permitted when status is RESUBMISSION_REQUIRED.
  // Never allows modifying an APPROVED identity record.
  // --------------------------------------------------------------------------
  router.post(
    '/resubmit',
    limiters.uploadLimiter,
    uploadDocs,
    async (req, res, next) => {
      const savedKeys = [];
      let oldKeysToDelete = [];
      try {
        const consentRaw = String(req.body?.consentAccepted || '').toLowerCase();
        if (!['true', '1', 'yes', 'on'].includes(consentRaw)) {
          return res.status(400).json({
            error:
              'You must confirm consent for private storage and manual review of your replacement document.',
            code: 'CONSENT_REQUIRED',
          });
        }

        const primaryFile = req.files?.idDocument?.[0];
        const primaryValidation = validateUploadedDocument(
          primaryFile,
          config.storage.maxUploadBytes
        );
        if (!primaryValidation.valid) {
          return res.status(primaryValidation.code === 'FILE_TOO_LARGE' ? 413 : 400).json({
            error: primaryValidation.error,
            code: primaryValidation.code || 'INVALID_DOCUMENT',
          });
        }

        const supportingFile = req.files?.supportingDocument?.[0] || null;
        let supportingValidation = null;
        if (supportingFile) {
          supportingValidation = validateUploadedDocument(
            supportingFile,
            config.storage.maxUploadBytes
          );
          if (!supportingValidation.valid) {
            return res
              .status(supportingValidation.code === 'FILE_TOO_LARGE' ? 413 : 400)
              .json({
                error: supportingValidation.error,
                code: supportingValidation.code || 'INVALID_SUPPORTING_DOCUMENT',
              });
          }
        }

        const db = getDb();
        const currentRes = await db.query(
          `SELECT id, student_id_number, student_id_normalized, verification_status,
                  document_storage_key, supporting_document_storage_key
             FROM student_verifications
            WHERE user_id = $1`,
          [req.user.id]
        );

        const current = currentRes.rows[0];
        if (!current) {
          return res.status(404).json({
            error: 'No existing verification record found. Please submit your initial verification first.',
            code: 'VERIFICATION_NOT_FOUND',
          });
        }

        if (current.verification_status === 'APPROVED') {
          return res.status(409).json({
            error: 'Approved student identities cannot be modified without an administrator-initiated review.',
            code: 'ALREADY_APPROVED',
          });
        }

        if (current.verification_status !== 'RESUBMISSION_REQUIRED') {
          return res.status(409).json({
            error: 'Resubmission is only allowed when an administrator has requested a new document.',
            code: 'RESUBMISSION_NOT_ALLOWED',
            verificationStatus: current.verification_status,
          });
        }

        let nextStudentId = current.student_id_number;
        let nextNormalized = current.student_id_normalized;
        if (req.body?.studentIdNumber && String(req.body.studentIdNumber).trim()) {
          const parsedId = studentIdSchema.safeParse(req.body.studentIdNumber);
          if (!parsedId.success) {
            return res.status(400).json({
              error: parsedId.error.issues[0]?.message || 'Invalid student ID number.',
              code: 'VALIDATION_ERROR',
            });
          }
          nextStudentId = parsedId.data;
          nextNormalized = normalizeStudentId(nextStudentId);
          if (nextNormalized !== current.student_id_normalized) {
            const dupCheck = await db.query(
              'SELECT id FROM student_verifications WHERE student_id_normalized = $1 AND id <> $2',
              [nextNormalized, current.id]
            );
            if (dupCheck.rowCount > 0) {
              return res.status(409).json({
                error: 'This student ID number has already been registered with another account.',
                code: 'DUPLICATE_STUDENT_ID',
              });
            }
          }
        }

        const savedPrimary = await storageService.save({
          buffer: primaryFile.buffer,
          extension: primaryValidation.extension,
          mimeType: primaryValidation.mimeType,
        });
        savedKeys.push(savedPrimary.storageKey);

        let savedSupporting = null;
        if (supportingFile && supportingValidation) {
          savedSupporting = await storageService.save({
            buffer: supportingFile.buffer,
            extension: supportingValidation.extension,
            mimeType: supportingValidation.mimeType,
          });
          savedKeys.push(savedSupporting.storageKey);
        }

        oldKeysToDelete = [
          current.document_storage_key,
          ...(savedSupporting && current.supporting_document_storage_key
            ? [current.supporting_document_storage_key]
            : []),
        ].filter(Boolean);

        const updatedRow = await withTransaction(async (client) => {
          const updateRes = await client.query(
            `UPDATE student_verifications
                SET student_id_number = $1,
                    student_id_normalized = $2,
                    document_storage_key = $3,
                    document_original_name = $4,
                    document_mime_type = $5,
                    document_size_bytes = $6,
                    supporting_document_storage_key = COALESCE($7, supporting_document_storage_key),
                    supporting_document_original_name = COALESCE($8, supporting_document_original_name),
                    supporting_document_mime_type = COALESCE($9, supporting_document_mime_type),
                    supporting_document_size_bytes = COALESCE($10, supporting_document_size_bytes),
                    verification_status = 'UNDER_REVIEW',
                    rejection_reason = NULL,
                    consent_accepted = TRUE,
                    consent_accepted_at = NOW(),
                    submitted_at = NOW(),
                    reviewed_at = NULL,
                    reviewed_by = NULL
              WHERE id = $11 AND user_id = $12 AND verification_status = 'RESUBMISSION_REQUIRED'
              RETURNING id, user_id, student_id_number, document_original_name,
                        document_mime_type, document_size_bytes,
                        supporting_document_storage_key, supporting_document_original_name,
                        supporting_document_mime_type, verification_status,
                        rejection_reason, consent_accepted_at, submitted_at,
                        reviewed_at, updated_at`,
            [
              nextStudentId,
              nextNormalized,
              savedPrimary.storageKey,
              primaryValidation.safeOriginalName,
              primaryValidation.mimeType,
              primaryValidation.sizeBytes,
              savedSupporting?.storageKey || null,
              supportingValidation?.safeOriginalName || null,
              supportingValidation?.mimeType || null,
              supportingValidation?.sizeBytes || null,
              current.id,
              req.user.id,
            ]
          );

          if (updateRes.rowCount === 0) {
            const err = new Error('Verification status changed. Please refresh and try again.');
            err.statusCode = 409;
            err.code = 'STATUS_CONFLICT';
            throw err;
          }

          await client.query(
            `INSERT INTO verification_audit_logs (
               verification_id, admin_id, previous_status, new_status, action, reason
             )
             VALUES ($1, NULL, 'RESUBMISSION_REQUIRED', 'UNDER_REVIEW', 'RESUBMITTED', $2)`,
            [current.id, 'Student uploaded a replacement verification document.']
          );

          return updateRes.rows[0];
        }, db);

        // Delete superseded private documents only after DB transaction commits
        for (const oldKey of oldKeysToDelete) {
          await storageService.delete(oldKey);
        }

        return res.status(200).json({
          message:
            'Replacement document submitted successfully. Your student ID is currently being reviewed.',
          verification: toStudentVerificationResponse(updatedRow),
        });
      } catch (err) {
        for (const key of savedKeys) {
          await storageService.delete(key);
        }
        next(err);
      }
    }
  );

  return router;
}
