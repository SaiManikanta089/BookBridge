-- ============================================================================
-- BookBridge Phase 1: ANITS Student Authentication & Email OTP Verification
-- Migration 001: Initial schema (users, otp_verifications, schema_migrations)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- Users table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name       VARCHAR(150) NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  email           VARCHAR(255) NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,
  college_name    VARCHAR(200) NOT NULL DEFAULT 'Anil Neerukonda Institute of Technology and Sciences (ANITS)',
  department      VARCHAR(100) NOT NULL CHECK (char_length(trim(department)) >= 1),
  admission_year  SMALLINT NOT NULL CHECK (admission_year >= 2000 AND admission_year <= 2100),
  email_verified  BOOLEAN NOT NULL DEFAULT FALSE,
  account_status  VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                    CHECK (account_status IN ('PENDING', 'ACTIVE', 'SUSPENDED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Database-level defense in depth: normalize lowercase & restrict domain
  CONSTRAINT users_email_lowercase CHECK (email = LOWER(email)),
  CONSTRAINT users_email_anits_domain CHECK (email ~* '^[^@\s]+@anits\.edu\.in$')
);

-- Indexes for common lookups
CREATE INDEX IF NOT EXISTS idx_users_department_year
  ON users (department, admission_year);

CREATE INDEX IF NOT EXISTS idx_users_account_status
  ON users (account_status);

-- Keep updated_at current on row updates
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------------------
-- OTP Verifications table
-- Stores only keyed cryptographic hashes of 6-digit OTPs (never plain text).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS otp_verifications (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  otp_hash        TEXT NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  attempts        SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_sent_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at     TIMESTAMPTZ NULL,
  invalidated_at  TIMESTAMPTZ NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Fast lookup for the latest OTP belonging to a user
CREATE INDEX IF NOT EXISTS idx_otp_verifications_user_created
  ON otp_verifications (user_id, created_at DESC);

-- Partial index for active (unverified & non-invalidated) OTPs
CREATE INDEX IF NOT EXISTS idx_otp_verifications_active
  ON otp_verifications (user_id, expires_at DESC)
  WHERE verified_at IS NULL AND invalidated_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_otp_verifications_expires_at
  ON otp_verifications (expires_at);
