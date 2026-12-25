-- ============================================================================
-- BookBridge Migration 005: Add SUPER_ADMIN role support (non-destructive)
-- Preserves all existing tables and data.
-- ============================================================================

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check CHECK (role IN ('STUDENT', 'ADMIN', 'SUPER_ADMIN'));

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_anits_domain;
ALTER TABLE users
  ADD CONSTRAINT users_email_anits_domain
  CHECK (role IN ('ADMIN', 'SUPER_ADMIN') OR email ~* '^[^@\s]+@anits\.edu\.in$');
