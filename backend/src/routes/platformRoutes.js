import express from 'express';
import {
  createRequireAuth,
  createRequireFullyVerifiedStudent,
} from '../middleware/auth.js';

/**
 * Protected BookBridge main-platform routes.
 * Backend strictly requires ALL 4 checks for students:
 *   1. @anits.edu.in domain
 *   2. Email OTP verified
 *   3. Student ID submitted
 *   4. Admin APPROVED status
 */
export function createPlatformRouter({ getDb, config }) {
  const router = express.Router();
  const requireAuth = createRequireAuth({ getDb, config });
  const requireFullyVerified = createRequireFullyVerifiedStudent(config);

  router.use(requireAuth, requireFullyVerified);

  router.get('/overview', (req, res) => {
    return res.status(200).json({
      accessGranted: true,
      message: 'Welcome to BookBridge — your ANITS student account is fully verified.',
      student: {
        fullName: req.user.full_name,
        email: req.user.email,
        department: req.user.department,
        admissionYear: Number(req.user.admission_year),
        collegeName: req.user.college_name,
        role: req.user.role,
        verificationStatus: ['ADMIN', 'SUPER_ADMIN'].includes(req.user.role) ? 'APPROVED' : req.user.verification_status,
      },
    });
  });

  return router;
}
