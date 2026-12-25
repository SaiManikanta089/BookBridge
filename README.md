# BookBridge — ANITS Dual Student Verification System

BookBridge is exclusively restricted to students of **Anil Neerukonda Institute of Technology and Sciences (ANITS)**.

Every student must complete **dual verification** before accessing the main platform:
1. Official `@anits.edu.in` college email domain validation
2. 6-digit email OTP verification (hashed, 5-minute expiry, 60s resend cooldown, 5-attempt limit)
3. ANITS student ID card upload (JPG/JPEG/PNG/PDF, max 5 MB, magic-byte validation, private storage)
4. Manual administrator review and approval (`APPROVED`)

## Architecture & Project Structure

- **Frontend**: React 19 + Vite + Tailwind CSS v4 (`frontend/`)
- **Backend**: Node.js + Express 5 + PostgreSQL (`pg`) + Multer + Nodemailer + JWT (`backend/`)
- **Database Migrations**:
  - `backend/src/db/migrations/001_init.sql` — `users`, `otp_verifications`, `updated_at` trigger
  - `backend/src/db/migrations/002_dual_verification.sql` — `users.role`, `users.privacy_consent_at`, `student_verifications`, `verification_audit_logs`

## Environment Variables (`backend/.env`)

Copy `backend/.env.example` to `backend/.env` and fill in:

- **Database**: `DATABASE_URL`, `DB_SSL`
- **Secrets** (generate two unique 64-byte hex strings): `JWT_SECRET`, `OTP_SECRET`
- **Cookies**: `COOKIE_NAME`, `COOKIE_SECURE` (`true` in production), `COOKIE_SAME_SITE`
- **College & Departments**: `ALLOWED_EMAIL_DOMAIN=anits.edu.in`, `COLLEGE_NAME`, optional `DEPARTMENT_CODES`
- **SMTP (Nodemailer)**: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_NAME`, `SMTP_FROM_EMAIL`
- **Private Storage**: `STORAGE_DRIVER=local`, `LOCAL_STORAGE_DIR=./private-storage`, `MAX_UPLOAD_BYTES=5242880`, `DOCUMENT_RETENTION_DAYS=365`
  - Future cloud storage placeholders: `STORAGE_BUCKET`, `STORAGE_REGION`, `STORAGE_ENDPOINT`

## Document Retention & Privacy Policy

- Documents are collected **only** for manual student identity verification after explicit student consent.
- Uploads are stored outside all public/static web roots under random UUID keys inside `backend/private-storage/verifications/` (git-ignored).
- Never expose `document_storage_key` or public file URLs in API responses.
- Access to documents is restricted strictly to:
  - The document owner (`GET /api/student-verification/document`)
  - Authorized `ADMIN` accounts (`GET /api/admin/verifications/:id/document`, logged as `DOCUMENT_VIEWED` in `verification_audit_logs`)
- Responses carry `Cache-Control: private, no-store, max-age=0` and `X-Content-Type-Options: nosniff`.
- Rejected/stale unapproved verification records should be purged after `DOCUMENT_RETENTION_DAYS` (default `365` days); superseded documents are automatically deleted from private storage after a successful resubmission.

## Setup & Commands

```powershell
# 1. Install dependencies
npm run install:all

# 2. Run database migrations (requires live PostgreSQL + backend/.env)
npm run migrate

# 3. Create the initial ADMIN account securely (no hardcoded credentials!)
npm --prefix backend run create-admin

# 4. Run backend & frontend
npm run dev:backend    # http://localhost:5000
npm run dev:frontend   # http://localhost:5173

# 5. Build frontend & run backend automated tests
npm run build:frontend
npm run test:backend
```

## API Endpoints

### Auth
- `GET /api/health`
- `GET /api/auth/config`
- `POST /api/auth/register` (always creates `role = 'STUDENT'`)
- `POST /api/auth/send-otp`
- `POST /api/auth/resend-otp`
- `POST /api/auth/verify-otp`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/auth/logout`

### Student Verification (`STUDENT` role required)
- `POST /api/student-verification/submit` (multipart: `studentIdNumber`, `idDocument`, optional `supportingDocument`, `consentAccepted`)
- `GET /api/student-verification/status`
- `POST /api/student-verification/resubmit` (allowed only when `RESUBMISSION_REQUIRED`; blocked when `APPROVED`)
- `GET /api/student-verification/document` (owner-only private stream)

### Main Platform Gate (all 4 verification rules enforced server-side)
- `GET /api/platform/overview`

### Admin Console (`ADMIN` role required)
- `GET /api/admin/verifications` (supports `?status=&search=&page=&limit=`)
- `GET /api/admin/verifications/:id`
- `GET /api/admin/verifications/:id/document` (private stream, audit-logged)
- `PUT /api/admin/verifications/:id/approve`
- `PUT /api/admin/verifications/:id/reject` (requires `reason`)
- `PUT /api/admin/verifications/:id/request-resubmission` (requires `reason`)
- `GET /api/admin/verification-audit-logs`
