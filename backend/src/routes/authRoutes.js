import express from 'express';
import { withTransaction } from '../db/pool.js';
import {
  generateNumericOtp,
  hashOtp,
  hashPassword,
  runDummyPasswordCheck,
  verifyOtpHash,
  verifyPassword,
} from '../utils/crypto.js';
import { parseAnitsEmailMetadata } from '../utils/emailParser.js';
import {
  buildEmailOnlySchema,
  buildLoginSchema,
  buildRegisterSchema,
  buildVerifyOtpSchema,
  formatZodErrors,
} from '../validation/authSchemas.js';
import {
  createRequireAuth,
  getAuthCookieOptions,
  getClearCookieOptions,
  signAuthToken,
  toPublicUser,
} from '../middleware/auth.js';
import { createAuthRateLimiters } from '../middleware/rateLimit.js';
import { isAllowedCollegeEmail } from '../utils/emailParser.js';

function getCooldownRemainingSeconds(lastSentAt, cooldownSeconds) {
  if (!lastSentAt) return 0;
  const elapsedMs = Date.now() - new Date(lastSentAt).getTime();
  const remaining = Math.ceil((cooldownSeconds * 1000 - elapsedMs) / 1000);
  return remaining > 0 ? remaining : 0;
}

export function createAuthRouter({
  getDb,
  emailService,
  config,
  rateLimitEnabled = true,
}) {
  const router = express.Router();
  const requireAuth = createRequireAuth({ getDb, config });
  const limiters = createAuthRateLimiters({ enabled: rateLimitEnabled });

  const registerSchema = buildRegisterSchema(config);
  const emailOnlySchema = buildEmailOnlySchema(config);
  const verifyOtpSchema = buildVerifyOtpSchema(config);
  const loginSchema = buildLoginSchema(config);

  const genericOtpSentMessage =
    'If an eligible pending account exists for that email address, a new 6-digit verification code has been sent.';

  // --------------------------------------------------------------------------
  // GET /api/auth/config — Public non-sensitive domain & department config
  // --------------------------------------------------------------------------
  router.get('/config', (_req, res) => {
    res.json({
      collegeName: config.collegeName,
      allowedDomain: config.allowedEmailDomain,
      departmentCodes: config.departmentCodes,
      otpExpiryMinutes: config.otpExpiryMinutes,
      otpResendCooldownSeconds: config.otpResendCooldownSeconds,
      smtpConfigured: emailService.isConfigured(),
      maxUploadBytes: config.storage?.maxUploadBytes || 5 * 1024 * 1024,
      retentionDays: config.storage?.retentionDays || 365,
    });
  });

  // --------------------------------------------------------------------------
  // POST /api/auth/register
  // --------------------------------------------------------------------------
  router.post('/register', limiters.registerLimiter, async (req, res, next) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          ...formatZodErrors(parsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const { fullName, email, department, admissionYear, password } = parsed.data;

      if (!emailService.isConfigured()) {
        return res.status(503).json({
          error:
            'Email verification service is not configured yet. Please ask the administrator to configure SMTP credentials in backend/.env.',
          code: 'EMAIL_SERVICE_NOT_CONFIGURED',
        });
      }

      const passwordHash = await hashPassword(password);
      const otp = generateNumericOtp(6);
      const db = getDb();

      let createdUser;
      let otpRecordId;
      let expiresAt;

      try {
        await withTransaction(async (client) => {
          const existing = await client.query(
            'SELECT id FROM users WHERE email = $1',
            [email]
          );

          if (existing.rowCount > 0) {
            const dupError = new Error(
              'Unable to complete registration with the provided details. Please verify your information or sign in if you already have an account.'
            );
            dupError.code = 'REGISTRATION_CONFLICT';
            dupError.statusCode = 409;
            throw dupError;
          }

          const userInsert = await client.query(
            `INSERT INTO users (
               full_name, email, password_hash, college_name,
               department, admission_year, email_verified, account_status
             )
             VALUES ($1, $2, $3, $4, $5, $6, FALSE, 'PENDING')
             RETURNING id, full_name, email, college_name, department,
                       admission_year, email_verified, account_status,
                       created_at, updated_at`,
            [fullName, email, passwordHash, config.collegeName, department, admissionYear]
          );

          createdUser = userInsert.rows[0];
          const otpHash = hashOtp(otp, createdUser.id, config.otpSecret);
          expiresAt = new Date(
            Date.now() + config.otpExpiryMinutes * 60 * 1000
          );

          const otpInsert = await client.query(
            `INSERT INTO otp_verifications (user_id, otp_hash, expires_at, last_sent_at)
             VALUES ($1, $2, $3, NOW())
             RETURNING id`,
            [createdUser.id, otpHash, expiresAt]
          );
          otpRecordId = otpInsert.rows[0].id;
        }, db);
      } catch (err) {
        if (err.code === 'REGISTRATION_CONFLICT' || err.code === '23505') {
          return res.status(409).json({
            error:
              'Unable to complete registration with the provided details. Please verify your information or sign in if you already have an account.',
            code: 'REGISTRATION_CONFLICT',
          });
        }
        throw err;
      }

      // Send OTP email outside the DB transaction; roll back new user if delivery fails
      // so the student isn't stuck with an unreachable pending account.
      try {
        await emailService.sendOtpEmail({
          to: createdUser.email,
          fullName: createdUser.full_name,
          otp,
          expiryMinutes: config.otpExpiryMinutes,
        });
      } catch (mailErr) {
        await db
          .query('DELETE FROM users WHERE id = $1 AND email_verified = FALSE', [
            createdUser.id,
          ])
          .catch(() => {});
        return res.status(mailErr.statusCode || 502).json({
          error:
            mailErr.message ||
            'Unable to send the verification email. Please try again later.',
          code: mailErr.code || 'EMAIL_DELIVERY_FAILED',
        });
      }

      const detectedMeta = parseAnitsEmailMetadata(
        email,
        config.allowedEmailDomain,
        config.departmentCodes
      );

      return res.status(201).json({
        message:
          'Registration successful. A 6-digit verification code has been sent to your ANITS email address.',
        email: createdUser.email,
        otpId: otpRecordId,
        expiresAt: expiresAt.toISOString(),
        resendCooldownSeconds: config.otpResendCooldownSeconds,
        detectedFromEmail: detectedMeta.detected,
      });
    } catch (err) {
      next(err);
    }
  });

  // --------------------------------------------------------------------------
  // Shared handler for POST /api/auth/send-otp & POST /api/auth/resend-otp
  // --------------------------------------------------------------------------
  async function handleSendOtp(req, res, next) {
    try {
      const parsed = emailOnlySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          ...formatZodErrors(parsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const { email } = parsed.data;

      if (!emailService.isConfigured()) {
        return res.status(503).json({
          error:
            'Email verification service is not configured yet. Please configure SMTP credentials in backend/.env.',
          code: 'EMAIL_SERVICE_NOT_CONFIGURED',
        });
      }

      const db = getDb();
      let targetUser = null;
      let otp = null;
      let expiresAt = null;
      let cooldownRemaining = 0;

      await withTransaction(async (client) => {
        const userResult = await client.query(
          `SELECT id, full_name, email, email_verified, account_status
             FROM users
            WHERE email = $1
            FOR UPDATE`,
          [email]
        );

        const user = userResult.rows[0];
        // Do not reveal whether the email exists or is already verified
        if (!user || user.email_verified || user.account_status !== 'PENDING') {
          return;
        }

        const latestOtpResult = await client.query(
          `SELECT id, last_sent_at
             FROM otp_verifications
            WHERE user_id = $1
            ORDER BY created_at DESC
            LIMIT 1`,
          [user.id]
        );

        const latestOtp = latestOtpResult.rows[0];
        if (latestOtp) {
          cooldownRemaining = getCooldownRemainingSeconds(
            latestOtp.last_sent_at,
            config.otpResendCooldownSeconds
          );
          if (cooldownRemaining > 0) {
            return;
          }
        }

        // Invalidate all previously issued unverified OTPs for this user
        await client.query(
          `UPDATE otp_verifications
              SET invalidated_at = NOW()
            WHERE user_id = $1
              AND verified_at IS NULL
              AND invalidated_at IS NULL`,
          [user.id]
        );

        otp = generateNumericOtp(6);
        const otpHash = hashOtp(otp, user.id, config.otpSecret);
        expiresAt = new Date(
          Date.now() + config.otpExpiryMinutes * 60 * 1000
        );

        await client.query(
          `INSERT INTO otp_verifications (user_id, otp_hash, expires_at, last_sent_at)
           VALUES ($1, $2, $3, NOW())`,
          [user.id, otpHash, expiresAt]
        );

        targetUser = user;
      }, db);

      if (cooldownRemaining > 0) {
        return res.status(429).json({
          error: `Please wait ${cooldownRemaining} seconds before requesting another verification code.`,
          code: 'RESEND_COOLDOWN',
          retryAfterSeconds: cooldownRemaining,
        });
      }

      if (targetUser && otp) {
        try {
          await emailService.sendOtpEmail({
            to: targetUser.email,
            fullName: targetUser.full_name,
            otp,
            expiryMinutes: config.otpExpiryMinutes,
          });
        } catch (mailErr) {
          // Invalidate the newly inserted OTP so the student isn't blocked by cooldown on retry
          await db
            .query(
              `UPDATE otp_verifications
                  SET invalidated_at = NOW()
                WHERE user_id = $1 AND verified_at IS NULL AND invalidated_at IS NULL`,
              [targetUser.id]
            )
            .catch(() => {});

          return res.status(mailErr.statusCode || 502).json({
            error:
              mailErr.message ||
              'Unable to send verification email right now. Please try again later.',
            code: mailErr.code || 'EMAIL_DELIVERY_FAILED',
          });
        }
      }

      return res.status(200).json({
        message: genericOtpSentMessage,
        resendCooldownSeconds: config.otpResendCooldownSeconds,
        ...(targetUser && expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
      });
    } catch (err) {
      next(err);
    }
  }

  router.post('/send-otp', limiters.otpGenerateLimiter, handleSendOtp);
  router.post('/resend-otp', limiters.otpGenerateLimiter, handleSendOtp);

  // --------------------------------------------------------------------------
  // POST /api/auth/verify-otp
  // --------------------------------------------------------------------------
  router.post('/verify-otp', limiters.otpVerifyLimiter, async (req, res, next) => {
    try {
      const parsed = verifyOtpSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          ...formatZodErrors(parsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const { email, otp } = parsed.data;
      const db = getDb();

      const outcome = await withTransaction(async (client) => {
        const userResult = await client.query(
          `SELECT id, email, email_verified, account_status
             FROM users
            WHERE email = $1
            FOR UPDATE`,
          [email]
        );

        const user = userResult.rows[0];
        if (!user) {
          return { status: 400, code: 'INVALID_OTP', error: 'Invalid or expired verification code.' };
        }

        if (user.email_verified && user.account_status === 'ACTIVE') {
          return {
            status: 200,
            alreadyVerified: true,
            message: 'Your email address is already verified. You can sign in now.',
          };
        }

        if (user.account_status === 'SUSPENDED') {
          return {
            status: 403,
            code: 'ACCOUNT_SUSPENDED',
            error: 'This account is currently suspended. Please contact support.',
          };
        }

        const otpResult = await client.query(
          `SELECT id, otp_hash, expires_at, attempts, verified_at, invalidated_at
             FROM otp_verifications
            WHERE user_id = $1
              AND verified_at IS NULL
              AND invalidated_at IS NULL
            ORDER BY created_at DESC
            LIMIT 1
            FOR UPDATE`,
          [user.id]
        );

        const otpRow = otpResult.rows[0];
        if (!otpRow) {
          return {
            status: 400,
            code: 'OTP_NOT_FOUND',
            error: 'No active verification code found. Please request a new code.',
          };
        }

        if (new Date(otpRow.expires_at).getTime() <= Date.now()) {
          await client.query(
            'UPDATE otp_verifications SET invalidated_at = NOW() WHERE id = $1',
            [otpRow.id]
          );
          return {
            status: 400,
            code: 'OTP_EXPIRED',
            error: 'This verification code has expired. Please request a new code.',
          };
        }

        if (Number(otpRow.attempts) >= config.otpMaxAttempts) {
          await client.query(
            'UPDATE otp_verifications SET invalidated_at = NOW() WHERE id = $1',
            [otpRow.id]
          );
          return {
            status: 429,
            code: 'OTP_MAX_ATTEMPTS',
            error: 'Too many incorrect attempts. Please request a new verification code.',
          };
        }

        const isMatch = verifyOtpHash(otp, user.id, otpRow.otp_hash, config.otpSecret);
        if (!isMatch) {
          const nextAttempts = Number(otpRow.attempts) + 1;
          const remaining = Math.max(0, config.otpMaxAttempts - nextAttempts);

          if (remaining === 0) {
            await client.query(
              `UPDATE otp_verifications
                  SET attempts = $1, invalidated_at = NOW()
                WHERE id = $2`,
              [nextAttempts, otpRow.id]
            );
            return {
              status: 429,
              code: 'OTP_MAX_ATTEMPTS',
              error: 'Too many incorrect attempts. This code has been invalidated; please request a new code.',
              attemptsRemaining: 0,
            };
          }

          await client.query(
            'UPDATE otp_verifications SET attempts = $1 WHERE id = $2',
            [nextAttempts, otpRow.id]
          );

          return {
            status: 400,
            code: 'INVALID_OTP',
            error: `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
            attemptsRemaining: remaining,
          };
        }

        // Valid OTP: mark OTP verified, invalidate any other pending rows, activate user
        await client.query(
          'UPDATE otp_verifications SET verified_at = NOW() WHERE id = $1',
          [otpRow.id]
        );
        await client.query(
          `UPDATE otp_verifications
              SET invalidated_at = NOW()
            WHERE user_id = $1 AND id <> $2 AND verified_at IS NULL AND invalidated_at IS NULL`,
          [user.id, otpRow.id]
        );
        await client.query(
          `UPDATE users
              SET email_verified = TRUE, account_status = 'ACTIVE'
            WHERE id = $1`,
          [user.id]
        );

        return {
          status: 200,
          verified: true,
          message: 'Your ANITS email has been verified successfully. You can now sign in.',
        };
      }, db);

      if (outcome.error) {
        return res.status(outcome.status).json({
          error: outcome.error,
          code: outcome.code,
          ...(outcome.attemptsRemaining !== undefined
            ? { attemptsRemaining: outcome.attemptsRemaining }
            : {}),
        });
      }

      return res.status(outcome.status).json({
        message: outcome.message,
        verified: Boolean(outcome.verified || outcome.alreadyVerified),
      });
    } catch (err) {
      next(err);
    }
  });

  // --------------------------------------------------------------------------
  // POST /api/auth/login
  // --------------------------------------------------------------------------
  router.post('/login', limiters.loginLimiter, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          ...formatZodErrors(parsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const { email, password } = parsed.data;
      const db = getDb();

      const result = await db.query(
        `SELECT u.id, u.full_name, u.email, u.role, u.password_hash, u.college_name,
                u.department, u.admission_year, u.email_verified, u.account_status,
                u.created_at, u.updated_at,
                sv.id AS verification_id,
                sv.verification_status,
                sv.rejection_reason,
                sv.submitted_at,
                sv.reviewed_at
           FROM users u
           LEFT JOIN student_verifications sv ON sv.user_id = u.id
          WHERE u.email = $1`,
        [email]
      );

      const user = result.rows[0];
      if (!user) {
        await runDummyPasswordCheck(password);
        return res.status(401).json({
          error: 'Invalid email address or password.',
          code: 'INVALID_CREDENTIALS',
        });
      }

      // Enforce @anits.edu.in strictly for all student logins (admin CLI accounts may use institutional email)
      if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role) && !isAllowedCollegeEmail(user.email, config.allowedEmailDomain)) {
        await runDummyPasswordCheck(password);
        return res.status(403).json({
          error: `Only official @${config.allowedEmailDomain} college email addresses are allowed.`,
          code: 'INVALID_DOMAIN',
        });
      }

      const passwordMatches = await verifyPassword(password, user.password_hash);
      if (!passwordMatches) {
        return res.status(401).json({
          error: 'Invalid email address or password.',
          code: 'INVALID_CREDENTIALS',
        });
      }

      if (!user.email_verified || user.account_status === 'PENDING') {
        return res.status(403).json({
          error:
            'Please verify your ANITS email address before signing in.',
          code: 'EMAIL_NOT_VERIFIED',
          email: user.email,
        });
      }

      if (user.account_status !== 'ACTIVE') {
        return res.status(403).json({
          error: 'Your account is not active. Please contact the administrator.',
          code: 'ACCOUNT_INACTIVE',
        });
      }

      const token = signAuthToken(user, config);
      res.cookie(config.cookieName, token, getAuthCookieOptions(config));

      return res.status(200).json({
        message: 'Signed in successfully.',
        user: toPublicUser(user),
      });
    } catch (err) {
      next(err);
    }
  });

  // --------------------------------------------------------------------------
  // GET /api/auth/me (Protected)
  // --------------------------------------------------------------------------
  router.get('/me', requireAuth, (req, res) => {
    return res.status(200).json({
      user: toPublicUser(req.user),
    });
  });

  // --------------------------------------------------------------------------
  // POST /api/auth/logout
  // --------------------------------------------------------------------------
  router.post('/logout', (_req, res) => {
    res.clearCookie(config.cookieName, getClearCookieOptions(config));
    return res.status(200).json({
      message: 'Signed out successfully.',
    });
  });

  return router;
}
