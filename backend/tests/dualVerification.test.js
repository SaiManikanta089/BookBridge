import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { newDb } from 'pg-mem';
import { createApp } from '../src/app.js';
import { createLocalPrivateStorage } from '../src/services/storageService.js';
import { hashPassword } from '../src/utils/crypto.js';

// Minimal valid magic-byte buffers for PNG, JPEG, and PDF
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');
const FAKE_IMAGE_HTML = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');

function createTestDatabase() {
  const mem = newDb({ autoCreateForeignKeyIndices: true });

  mem.public.registerFunction({
    name: 'gen_random_uuid',
    returns: 'uuid',
    impure: true,
    implementation: () => crypto.randomUUID(),
  });

  mem.public.none(`
    CREATE TABLE users (
      id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      full_name          VARCHAR(150) NOT NULL,
      email              VARCHAR(255) NOT NULL UNIQUE,
      password_hash      TEXT NOT NULL,
      role               VARCHAR(20) NOT NULL DEFAULT 'STUDENT',
      college_name       VARCHAR(200) NOT NULL DEFAULT 'Anil Neerukonda Institute of Technology and Sciences (ANITS)',
      department         VARCHAR(100) NOT NULL,
      admission_year     SMALLINT NOT NULL,
      email_verified     BOOLEAN NOT NULL DEFAULT FALSE,
      account_status     VARCHAR(20) NOT NULL DEFAULT 'PENDING',
      privacy_consent_at TIMESTAMPTZ NULL,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE otp_verifications (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      otp_hash        TEXT NOT NULL,
      expires_at      TIMESTAMPTZ NOT NULL,
      attempts        SMALLINT NOT NULL DEFAULT 0,
      last_sent_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      verified_at     TIMESTAMPTZ NULL,
      invalidated_at  TIMESTAMPTZ NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE student_verifications (
      id                                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id                             UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      student_id_number                   VARCHAR(64) NOT NULL,
      student_id_normalized               VARCHAR(64) NOT NULL UNIQUE,
      document_storage_key                TEXT NOT NULL,
      document_original_name              VARCHAR(255) NOT NULL,
      document_mime_type                  VARCHAR(100) NOT NULL,
      document_size_bytes                 INTEGER NOT NULL,
      supporting_document_storage_key     TEXT NULL,
      supporting_document_original_name   VARCHAR(255) NULL,
      supporting_document_mime_type       VARCHAR(100) NULL,
      supporting_document_size_bytes      INTEGER NULL,
      verification_status                 VARCHAR(30) NOT NULL DEFAULT 'UNDER_REVIEW',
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

    CREATE TABLE verification_audit_logs (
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
  `);

  const { Pool } = mem.adapters.createPg();
  return new Pool();
}

describe('BookBridge Dual Student Verification System', () => {
  let db;
  let tempStorageDir;
  let storageService;
  let sentEmails;
  let app;

  const TEST_CONFIG = {
    nodeEnv: 'test',
    isProduction: false,
    port: 0,
    frontendOrigin: 'http://localhost:5173',
    databaseUrl: 'pg-mem://local',
    dbSsl: false,
    jwtSecret: crypto.randomBytes(48).toString('hex'),
    jwtExpiresIn: '1h',
    otpSecret: crypto.randomBytes(48).toString('hex'),
    cookieName: 'bookbridge_session',
    cookieDomain: undefined,
    cookieSecure: false,
    cookieSameSite: 'lax',
    otpExpiryMinutes: 5,
    otpResendCooldownSeconds: 60,
    otpMaxAttempts: 5,
    allowedEmailDomain: 'anits.edu.in',
    collegeName: 'Anil Neerukonda Institute of Technology and Sciences (ANITS)',
    departmentCodes: [],
    smtp: {
      host: 'smtp.test.local',
      port: 587,
      secure: false,
      user: 'test',
      pass: 'test',
      fromName: 'BookBridge Test',
      fromEmail: 'noreply@test.local',
    },
    storage: {
      driver: 'local',
      localDir: '',
      maxUploadBytes: 5 * 1024 * 1024,
      retentionDays: 365,
    },
  };

  const adminCreds = {
    fullName: 'Verification Admin',
    email: 'admin@anits.edu.in',
    password: 'AdminStrong!Pass2025',
  };

  const studentA = {
    fullName: 'Student Alpha',
    email: 'alpha.25.csm@anits.edu.in',
    department: 'CSM',
    admissionYear: 2025,
    password: 'AlphaPassword!2025',
    confirmPassword: 'AlphaPassword!2025',
  };

  const studentB = {
    fullName: 'Student Beta',
    email: 'beta.25.cse@anits.edu.in',
    department: 'CSE',
    admissionYear: 2025,
    password: 'BetaPassword!2025',
    confirmPassword: 'BetaPassword!2025',
  };

  async function registerVerifyAndLogin(student) {
    // Attempt privilege escalation with role: 'ADMIN' — must be ignored!
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({ ...student, role: 'ADMIN' });
    assert.equal(regRes.status, 201);

    const emailMsg = sentEmails.find((m) => m.to === student.email);
    assert.ok(emailMsg);

    const verifyRes = await request(app)
      .post('/api/auth/verify-otp')
      .send({ email: student.email, otp: emailMsg.otp });
    assert.equal(verifyRes.status, 200);

    const agent = request.agent(app);
    const loginRes = await agent
      .post('/api/auth/login')
      .send({ email: student.email, password: student.password });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.role, 'STUDENT');
    assert.equal(loginRes.body.user.verificationStatus, 'NOT_SUBMITTED');

    return agent;
  }

  async function seedAndLoginAdmin() {
    const hash = await hashPassword(adminCreds.password);
    await db.query(
      `INSERT INTO users (full_name, email, password_hash, role, college_name, department, admission_year, email_verified, account_status)
       VALUES ($1, $2, $3, 'ADMIN', $4, 'ADMIN', 2025, TRUE, 'ACTIVE')`,
      [adminCreds.fullName, adminCreds.email, hash, TEST_CONFIG.collegeName]
    );

    const adminAgent = request.agent(app);
    const loginRes = await adminAgent
      .post('/api/auth/login')
      .send({ email: adminCreds.email, password: adminCreds.password });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.role, 'ADMIN');
    return adminAgent;
  }

  before(async () => {
    db = createTestDatabase();
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bookbridge-test-'));
    TEST_CONFIG.storage.localDir = tempStorageDir;
    storageService = createLocalPrivateStorage({ baseDir: tempStorageDir });
    sentEmails = [];

    app = createApp({
      getDb: () => db,
      emailService: {
        isConfigured: () => true,
        async sendOtpEmail(payload) {
          sentEmails.push(payload);
        },
      },
      storageService,
      config: TEST_CONFIG,
      rateLimitEnabled: false,
    });
  });

  beforeEach(async () => {
    sentEmails.length = 0;
    await db.query('DELETE FROM verification_audit_logs');
    await db.query('DELETE FROM student_verifications');
    await db.query('DELETE FROM otp_verifications');
    await db.query('DELETE FROM users');
  });

  after(async () => {
    await db.end();
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  });

  it('prevents self-assignment of ADMIN role and requires student ID before platform access', async () => {
    const agent = await registerVerifyAndLogin(studentA);

    const platformBlocked = await agent.get('/api/platform/overview');
    assert.equal(platformBlocked.status, 403);
    assert.equal(platformBlocked.body.code, 'ID_SUBMISSION_REQUIRED');
  });

  it('rejects missing student ID, missing consent, invalid/spoofed uploads, and oversized files', async () => {
    const agent = await registerVerifyAndLogin(studentA);

    // Missing student ID
    const missingId = await agent
      .post('/api/student-verification/submit')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PNG, { filename: 'id.png', contentType: 'image/png' });
    assert.equal(missingId.status, 400);

    // Missing consent
    const missingConsent = await agent
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'A25126511001')
      .attach('idDocument', VALID_PNG, { filename: 'id.png', contentType: 'image/png' });
    assert.equal(missingConsent.status, 400);
    assert.equal(missingConsent.body.code, 'CONSENT_REQUIRED');

    // Spoofed HTML file disguised as PNG (magic bytes mismatch!)
    const spoofed = await agent
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'A25126511001')
      .field('consentAccepted', 'true')
      .attach('idDocument', FAKE_IMAGE_HTML, { filename: 'evil.png', contentType: 'image/png' });
    assert.equal(spoofed.status, 400);
    assert.equal(spoofed.body.code, 'INVALID_FILE_CONTENT');

    // Disallowed extension (.svg)
    const badExt = await agent
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'A25126511001')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PNG, { filename: 'card.svg', contentType: 'image/svg+xml' });
    assert.equal(badExt.status, 400);
    assert.equal(badExt.body.code, 'INVALID_FILE_TYPE');

    // Oversized file (> 5 MB)
    const bigBuffer = Buffer.alloc(5 * 1024 * 1024 + 100, 0x00);
    VALID_PNG.copy(bigBuffer, 0);
    const oversized = await agent
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'A25126511001')
      .field('consentAccepted', 'true')
      .attach('idDocument', bigBuffer, { filename: 'huge.png', contentType: 'image/png' });
    assert.equal(oversized.status, 413);
    assert.equal(oversized.body.code, 'FILE_TOO_LARGE');
  });

  it('prevents duplicate student ID numbers across accounts (normalized)', async () => {
    const agentA = await registerVerifyAndLogin(studentA);
    const agentB = await registerVerifyAndLogin(studentB);

    const first = await agentA
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'A25-1265-001')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PNG, { filename: 'card-a.png', contentType: 'image/png' });
    assert.equal(first.status, 201);
    assert.equal(first.body.verification.verificationStatus, 'UNDER_REVIEW');

    // Private storage key must NEVER be exposed in JSON response
    const storedRow = (
      await db.query('SELECT document_storage_key FROM student_verifications WHERE id = $1', [
        first.body.verification.id,
      ])
    ).rows[0];
    const serialized = JSON.stringify(first.body);
    assert.ok(!serialized.includes('document_storage_key'));
    assert.ok(!serialized.includes('documentStorageKey'));
    assert.ok(!serialized.includes(storedRow.document_storage_key));

    // Same ID with different casing/hyphens must fail with 409
    const dup = await agentB
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'a251265001')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PNG, { filename: 'card-b.png', contentType: 'image/png' });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'DUPLICATE_STUDENT_ID');
  });

  it('blocks pending students from platform, blocks students from admin & private docs, then unlocks on admin approval', async () => {
    const studentAgent = await registerVerifyAndLogin(studentA);
    const adminAgent = await seedAndLoginAdmin();

    // Submit valid PNG + optional PDF
    const submitRes = await studentAgent
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'ANITS2025001')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PNG, { filename: 'anits-id.png', contentType: 'image/png' })
      .attach('supportingDocument', VALID_PDF, { filename: 'receipt.pdf', contentType: 'application/pdf' });
    assert.equal(submitRes.status, 201);
    const verificationId = submitRes.body.verification.id;

    // Pending student blocked from main platform
    const blocked = await studentAgent.get('/api/platform/overview');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'VERIFICATION_REQUIRED');
    assert.equal(blocked.body.verificationStatus, 'UNDER_REVIEW');

    // Student blocked from ALL admin endpoints
    assert.equal((await studentAgent.get('/api/admin/verifications')).status, 403);
    assert.equal((await studentAgent.get(`/api/admin/verifications/${verificationId}`)).status, 403);
    assert.equal((await studentAgent.get(`/api/admin/verifications/${verificationId}/document`)).status, 403);
    assert.equal((await studentAgent.put(`/api/admin/verifications/${verificationId}/approve`)).status, 403);
    assert.equal((await studentAgent.get('/api/admin/verification-audit-logs')).status, 403);

    // Unauthenticated blocked from private documents
    assert.equal((await request(app).get(`/api/admin/verifications/${verificationId}/document`)).status, 401);
    assert.equal((await request(app).get('/api/student-verification/document')).status, 401);

    // Owner CAN preview their own uploaded document
    const ownerDoc = await studentAgent.get('/api/student-verification/document');
    assert.equal(ownerDoc.status, 200);
    assert.equal(ownerDoc.headers['x-content-type-options'], 'nosniff');
    assert.ok(ownerDoc.headers['cache-control'].includes('no-store'));

    // Admin sees overview metrics + list + private preview (logged!)
    const listRes = await adminAgent.get('/api/admin/verifications?search=alpha&status=UNDER_REVIEW');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.stats.totalStudents, 1);
    assert.equal(listRes.body.stats.emailVerifiedStudents, 1);
    assert.equal(listRes.body.stats.pendingVerifications, 1);
    assert.equal(listRes.body.verifications.length, 1);
    assert.equal(listRes.body.verifications[0].document_storage_key, undefined);

    const adminDoc = await adminAgent.get(`/api/admin/verifications/${verificationId}/document`);
    assert.equal(adminDoc.status, 200);
    assert.equal(adminDoc.headers['content-type'], 'image/png');

    // Admin approves
    const approveRes = await adminAgent
      .put(`/api/admin/verifications/${verificationId}/approve`)
      .send({ notes: 'Matched name, roll number, and department.' });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.verification.verificationStatus, 'APPROVED');

    // Main platform NOW unlocked!
    const platformRes = await studentAgent.get('/api/platform/overview');
    assert.equal(platformRes.status, 200);
    assert.equal(platformRes.body.accessGranted, true);

    // Approved student CANNOT modify their approved identity via resubmit
    const lockedResubmit = await studentAgent
      .post('/api/student-verification/resubmit')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PNG, { filename: 'new.png', contentType: 'image/png' });
    assert.equal(lockedResubmit.status, 409);
    assert.equal(lockedResubmit.body.code, 'ALREADY_APPROVED');

    // Audit log recorded SUBMITTED, DOCUMENT_VIEWED, and APPROVED
    const logsRes = await adminAgent.get('/api/admin/verification-audit-logs');
    assert.equal(logsRes.status, 200);
    const actions = logsRes.body.logs.map((l) => l.action);
    assert.ok(actions.includes('SUBMITTED'));
    assert.ok(actions.includes('DOCUMENT_VIEWED'));
    assert.ok(actions.includes('APPROVED'));
  });

  it('supports admin rejection (reason required) and resubmission workflow', async () => {
    const studentAgent = await registerVerifyAndLogin(studentA);
    const adminAgent = await seedAndLoginAdmin();

    const submitRes = await studentAgent
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'ANITS2025009')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PNG, { filename: 'blurry.png', contentType: 'image/png' });
    const id = submitRes.body.verification.id;

    // Resubmission request without reason must fail validation
    const noReasonResub = await adminAgent
      .put(`/api/admin/verifications/${id}/request-resubmission`)
      .send({ reason: '' });
    assert.equal(noReasonResub.status, 400);

    // Request resubmission with reason succeeds
    const reqResub = await adminAgent
      .put(`/api/admin/verifications/${id}/request-resubmission`)
      .send({ reason: 'Photo is blurry; please upload a clear front scan.' });
    assert.equal(reqResub.status, 200);
    assert.equal(reqResub.body.verification.verificationStatus, 'RESUBMISSION_REQUIRED');

    // Track old storage key so we can confirm cleanup after resubmit
    const oldRow = (await db.query('SELECT document_storage_key FROM student_verifications WHERE id = $1', [id])).rows[0];
    assert.equal(await storageService.exists(oldRow.document_storage_key), true);

    // Student resubmits clear PDF
    const resubRes = await studentAgent
      .post('/api/student-verification/resubmit')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PDF, { filename: 'clear-id.pdf', contentType: 'application/pdf' });
    assert.equal(resubRes.status, 200);
    assert.equal(resubRes.body.verification.verificationStatus, 'UNDER_REVIEW');

    // Old file deleted from private storage
    assert.equal(await storageService.exists(oldRow.document_storage_key), false);

    // Rejection without reason must fail
    const noReasonReject = await adminAgent
      .put(`/api/admin/verifications/${id}/reject`)
      .send({});
    assert.equal(noReasonReject.status, 400);

    // Rejection with reason succeeds & blocks platform
    const rejectRes = await adminAgent
      .put(`/api/admin/verifications/${id}/reject`)
      .send({ reason: 'Details do not match ANITS student records.' });
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.body.verification.verificationStatus, 'REJECTED');

    const statusRes = await studentAgent.get('/api/student-verification/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.verification.verificationStatus, 'REJECTED');
    assert.equal(statusRes.body.verification.rejectionReason, 'Details do not match ANITS student records.');

    const blocked = await studentAgent.get('/api/platform/overview');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.verificationStatus, 'REJECTED');
  });
});
