-- ============================================================================
-- BookBridge Phase 2: Dual Student Verification System
-- Migration 002: RBAC roles, student_verifications, verification_audit_logs
-- ============================================================================

-- 1. Extend users table with role & privacy consent timestamp
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'STUDENT',
  ADD COLUMN IF NOT EXISTS privacy_consent_at TIMESTAMPTZ NULL;

-- Enforce valid role values
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check CHECK (role IN ('STUDENT', 'ADMIN'));

-- Keep strict @anits.edu.in requirement on all student accounts while allowing
-- securely provisioned administrator accounts via the CLI setup script.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_anits_domain;
ALTER TABLE users
  ADD CONSTRAINT users_email_anits_domain
  CHECK (role = 'ADMIN' OR email ~* '^[^@\s]+@anits\.edu\.in$');

CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);

-- ----------------------------------------------------------------------------
-- 2. Student Verifications table
-- Stores normalized unique student ID, private storage keys (never public URLs),
-- verification workflow state, and review metadata.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS student_verifications (
  id                                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                             UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  student_id_number                   VARCHAR(64) NOT NULL CHECK (char_length(trim(student_id_number)) >= 3),
  student_id_normalized               VARCHAR(64) NOT NULL UNIQUE,
  document_storage_key                TEXT NOT NULL,
  document_original_name              VARCHAR(255) NOT NULL,
  document_mime_type                  VARCHAR(100) NOT NULL
                                        CHECK (document_mime_type IN ('image/jpeg', 'image/png', 'application/pdf')),
  document_size_bytes                 INTEGER NOT NULL
                                        CHECK (document_size_bytes > 0 AND document_size_bytes <= 5242880),
  supporting_document_storage_key     TEXT NULL,
  supporting_document_original_name   VARCHAR(255) NULL,
  supporting_document_mime_type       VARCHAR(100) NULL
                                        CHECK (
                                          supporting_document_mime_type IS NULL OR
                                          supporting_document_mime_type IN ('image/jpeg', 'image/png', 'application/pdf')
                                        ),
  supporting_document_size_bytes      INTEGER NULL
                                        CHECK (
                                          supporting_document_size_bytes IS NULL OR
                                          (supporting_document_size_bytes > 0 AND supporting_document_size_bytes <= 5242880)
                                        ),
  verification_status                 VARCHAR(30) NOT NULL DEFAULT 'UNDER_REVIEW'
                                        CHECK (verification_status IN (
                                          'UNDER_REVIEW',
                                          'APPROVED',
                                          'REJECTED',
                                          'RESUBMISSION_REQUIRED'
                                        )),
  rejection_reason                    TEXT NULL,
  admin_notes                         TEXT NULL,
  consent_accepted                    BOOLEAN NOT NULL DEFAULT TRUE,
  consent_accepted_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_at                        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at                         TIMESTAMPTZ NULL,
  reviewed_by                         UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at                          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_student_verifications_status
  ON student_verifications (verification_status);

CREATE INDEX IF NOT EXISTS idx_student_verifications_submitted_at
  ON student_verifications (submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_student_verifications_reviewed_by
  ON student_verifications (reviewed_by);

DROP TRIGGER IF EXISTS trg_student_verifications_updated_at ON student_verifications;
CREATE TRIGGER trg_student_verifications_updated_at
  BEFORE UPDATE ON student_verifications
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Verification Audit Logs table
-- Immutable trail of every submission, resubmission, preview, and admin decision.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS verification_audit_logs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  verification_id   UUID NOT NULL REFERENCES student_verifications(id) ON DELETE CASCADE,
  admin_id          UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  previous_status   VARCHAR(30) NULL,
  new_status        VARCHAR(30) NOT NULL,
  action            VARCHAR(50) NOT NULL,
  reason            TEXT NULL,
  internal_notes    TEXT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_verification_audit_logs_verification
  ON verification_audit_logs (verification_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_verification_audit_logs_admin
  ON verification_audit_logs (admin_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_verification_audit_logs_action
  ON verification_audit_logs (action);
