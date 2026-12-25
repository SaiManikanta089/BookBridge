import jwt from 'jsonwebtoken';
import { env, requireSecret } from '../config/env.js';

export function signAuthToken(user, config = env) {
  const secret = requireSecret('JWT_SECRET', config.jwtSecret);
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role || 'STUDENT',
      college: user.college_name,
    },
    secret,
    {
      expiresIn: config.jwtExpiresIn,
      issuer: 'bookbridge-api',
      audience: 'bookbridge-users',
    }
  );
}

export function verifyAuthToken(token, config = env) {
  const secret = requireSecret('JWT_SECRET', config.jwtSecret);
  return jwt.verify(token, secret, {
    issuer: 'bookbridge-api',
    audience: 'bookbridge-users',
  });
}

export function getAuthCookieOptions(config = env) {
  const maxAgeMs = 7 * 24 * 60 * 60 * 1000;
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: '/',
    maxAge: maxAgeMs,
    ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
  };
}

export function getClearCookieOptions(config = env) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: '/',
    ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
  };
}

export const ADMIN_ROLES = ['ADMIN', 'SUPER_ADMIN'];

export function isAdminRole(role) {
  return ADMIN_ROLES.includes(role);
}

export function toPublicUser(row) {
  const verificationStatus = isAdminRole(row.role)
    ? 'APPROVED'
    : row.verification_status || 'NOT_SUBMITTED';

  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role || 'STUDENT',
    collegeName: row.college_name,
    department: row.department,
    admissionYear: Number(row.admission_year),
    emailVerified: Boolean(row.email_verified),
    accountStatus: row.account_status,
    verificationStatus,
    rejectionReason: row.rejection_reason || null,
    submittedAt: row.submitted_at || null,
    reviewedAt: row.reviewed_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createRequireAuth({ getDb, config = env }) {
  return async function requireAuth(req, res, next) {
    try {
      const token = req.cookies?.[config.cookieName];
      if (!token) {
        return res.status(401).json({
          error: 'Authentication required. Please sign in to continue.',
          code: 'UNAUTHORIZED',
        });
      }

      let payload;
      try {
        payload = verifyAuthToken(token, config);
      } catch {
        res.clearCookie(config.cookieName, getClearCookieOptions(config));
        return res.status(401).json({
          error: 'Your session has expired or is invalid. Please sign in again.',
          code: 'INVALID_SESSION',
        });
      }

      const db = getDb();
      const result = await db.query(
        `SELECT u.id, u.full_name, u.email, u.role, u.college_name, u.department,
                u.admission_year, u.email_verified, u.account_status,
                u.created_at, u.updated_at,
                sv.id AS verification_id,
                sv.verification_status,
                sv.rejection_reason,
                sv.submitted_at,
                sv.reviewed_at
           FROM users u
           LEFT JOIN student_verifications sv ON sv.user_id = u.id
          WHERE u.id = $1`,
        [payload.sub]
      );

      const user = result.rows[0];
      if (!user || !user.email_verified || user.account_status !== 'ACTIVE') {
        res.clearCookie(config.cookieName, getClearCookieOptions(config));
        return res.status(401).json({
          error: 'Account is not active or verified. Please sign in again.',
          code: 'ACCOUNT_INACTIVE',
        });
      }

      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(...allowedRoles) {
  return function roleGuard(req, res, next) {
    if (!req.user) {
      return res.status(401).json({
        error: 'Authentication required.',
        code: 'UNAUTHORIZED',
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: 'You do not have permission to access this resource.',
        code: 'FORBIDDEN',
      });
    }

    next();
  };
}

/**
 * Enforces ALL 4 platform entry requirements on backend APIs:
 * 1. Valid @anits.edu.in email domain
 * 2. Successful email OTP verification
 * 3. Submitted student ID record
 * 4. Admin APPROVED status
 * (Admins bypass student-specific ID verification.)
 */
export function createRequireFullyVerifiedStudent(config = env) {
  const allowedDomain = config.allowedEmailDomain.toLowerCase();

  return function requireFullyVerifiedStudent(req, res, next) {
    if (!req.user) {
      return res.status(401).json({
        error: 'Authentication required.',
        code: 'UNAUTHORIZED',
      });
    }

    if (isAdminRole(req.user.role)) {
      return next();
    }

    const emailDomain = String(req.user.email || '').toLowerCase().split('@')[1];
    if (emailDomain !== allowedDomain) {
      return res.status(403).json({
        error: `Only @${allowedDomain} accounts can access BookBridge.`,
        code: 'INVALID_DOMAIN',
      });
    }

    if (!req.user.email_verified) {
      return res.status(403).json({
        error: 'Please verify your ANITS email address before accessing BookBridge.',
        code: 'EMAIL_NOT_VERIFIED',
      });
    }

    if (!req.user.verification_id || !req.user.verification_status) {
      return res.status(403).json({
        error: 'Please submit your ANITS student ID card for verification to unlock BookBridge.',
        code: 'ID_SUBMISSION_REQUIRED',
        verificationStatus: 'NOT_SUBMITTED',
      });
    }

    if (req.user.verification_status !== 'APPROVED') {
      return res.status(403).json({
        error:
          req.user.verification_status === 'UNDER_REVIEW'
            ? 'Your student ID is currently being reviewed by an administrator.'
            : req.user.verification_status === 'RESUBMISSION_REQUIRED'
              ? 'Please upload a replacement student ID document to continue.'
              : 'Your student verification has been rejected. Please check your verification status for details.',
        code: 'VERIFICATION_REQUIRED',
        verificationStatus: req.user.verification_status,
      });
    }

    next();
  };
}
