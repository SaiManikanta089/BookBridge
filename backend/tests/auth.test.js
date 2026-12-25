import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { newDb } from 'pg-mem';
import { createApp } from '../src/app.js';
import {
  STUDENT_NAME_ERROR,
  isValidEmailNamePart,
  isValidStudentName,
  parseAnitsEmailMetadata,
  parseAnitsStudentEmail,
} from '../src/utils/emailParser.js';

/**
 * Automated integration tests for BookBridge Phase 1 Authentication & OTP.
 *
 * Uses `pg-mem` (in-memory PostgreSQL SQL engine) and a test-only SMTP spy
 * so all 12 required scenarios, SQL queries, transactions, hashing, JWT
 * cookies, and validation rules execute end-to-end without requiring live
 * external SMTP credentials or modifying `src/` with any mock auth logic.
 */

function createTestDatabase() {
  const mem = newDb({ autoCreateForeignKeyIndices: true });

  mem.public.registerFunction({
    name: 'gen_random_uuid',
    returns: 'uuid',
    impure: true,
    implementation: () => crypto.randomUUID(),
  });

  // Simplified table DDL matching backend/src/db/migrations/001_init.sql
  // (pg-mem does not support regex operator `~*`, plpgsql triggers, or partial WHERE indexes)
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
    localDir: './private-storage',
    maxUploadBytes: 5 * 1024 * 1024,
    retentionDays: 365,
  },
};

describe('ANITS email suffix parser', () => {
  it('extracts student name, admission year, and department from standard suffix', () => {
    const meta = parseAnitsEmailMetadata('koradasaimanikanta.25.csm@anits.edu.in');
    assert.deepEqual(meta, {
      studentName: 'koradasaimanikanta',
      admissionYear: 2025,
      department: 'CSM',
      departmentName: 'Computer Science and Engineering (AI & ML)',
      detected: true,
      error: null,
    });
  });

  it('supports all officially recognized ANITS department codes and aliases', () => {
    const cases = [
      ['student.25.cse@anits.edu.in', 'CSE'],
      ['student.25.csm@anits.edu.in', 'CSM'],
      ['student.25.csd@anits.edu.in', 'CSD'],
      ['student.25.csc@anits.edu.in', 'CSC'],
      ['student.25.aids@anits.edu.in', 'AIDS'],
      ['student.25.ece@anits.edu.in', 'ECE'],
      ['student.25.eee@anits.edu.in', 'EEE'],
      ['student.25.it@anits.edu.in', 'IT'],
      ['student.25.mech@anits.edu.in', 'MECH'],
      ['student.25.mec@anits.edu.in', 'MECH'],
      ['student.25.civil@anits.edu.in', 'CIVIL'],
      ['student.25.civ@anits.edu.in', 'CIVIL'],
      ['student.25.che@anits.edu.in', 'CHE'],
    ];

    for (const [email, expectedDept] of cases) {
      const parsed = parseAnitsStudentEmail(email);
      assert.equal(parsed.valid, true, `Expected valid ANITS email: ${email}`);
      assert.equal(parsed.department, expectedDept, `Unexpected dept for ${email}`);
      assert.equal(parsed.admissionYear, 2025);
      assert.equal(parsed.studentName, 'student');
    }
  });

  it('rejects non-standard, malformed, or unrecognized ANITS email suffixes', () => {
    const invalidEmails = [
      'student@anits.edu.in',
      'student.csm@anits.edu.in',
      'student.2025.csm@anits.edu.in',
      'student.25.xyz@anits.edu.in',
      'student.99.csm@anits.edu.in',
      'student.00.csm@anits.edu.in',
      '12345.25.csm@anits.edu.in',
      'a.25.csm@anits.edu.in',
    ];

    for (const email of invalidEmails) {
      const meta = parseAnitsEmailMetadata(email);
      assert.equal(meta.detected, false, `Expected detected=false for ${email}`);
      assert.equal(meta.admissionYear, null);
      assert.equal(meta.department, null);
      assert.ok(typeof meta.error === 'string' && meta.error.length > 0);
    }
  });

  it('rejects non-ANITS domains', () => {
    const meta = parseAnitsEmailMetadata('koradasaimanikanta.25.csm@gmail.com');
    assert.equal(meta.detected, false);
    assert.equal(meta.admissionYear, null);
    assert.equal(meta.department, null);
  });

  it('validates student names strictly (allows spaces, hyphens, apostrophes, initials; rejects dots/digits/symbols)', () => {
    for (const valid of [
      'Korada Sai Manikanta',
      '  Mary-Jane Watson  ',
      "O'Brien Connor",
      'K. Sai Manikanta',
      'S. K.',
      'José García',
      'సాయి మణికంఠ',
    ]) {
      assert.equal(isValidStudentName(valid), true, `Expected valid name: "${valid}"`);
    }

    for (const invalid of [
      '',
      '   ',
      '.',
      '...',
      '---',
      "'''",
      '12345',
      'Sai123',
      'Korada_Sai',
      '@#$%',
      '..Sai',
      'Sai..Manikanta',
      'A',
    ]) {
      assert.equal(isValidStudentName(invalid), false, `Expected invalid name: "${invalid}"`);
    }
  });

  it('validates name portion extracted from ANITS college email', () => {
    assert.equal(isValidEmailNamePart('koradasaimanikanta.25.csm@anits.edu.in'), true);
    assert.equal(isValidEmailNamePart('john.doe.25.cse@anits.edu.in'), true);
    assert.equal(isValidEmailNamePart('12345.25.csm@anits.edu.in'), false);
    assert.equal(isValidEmailNamePart('99999@anits.edu.in'), false);
  });
});

describe('BookBridge Phase 1 Auth & OTP API', () => {
  let db;
  let sentEmails;
  let app;

  const validStudent = {
    fullName: 'Korada Sai Manikanta',
    email: 'koradasaimanikanta.25.csm@anits.edu.in',
    department: 'CSM',
    admissionYear: 2025,
    password: 'StrongPassword!2025',
    confirmPassword: 'StrongPassword!2025',
  };

  before(() => {
    db = createTestDatabase();
    sentEmails = [];
    const emailSpy = {
      isConfigured: () => true,
      async sendOtpEmail(payload) {
        sentEmails.push(payload);
      },
    };
    app = createApp({
      getDb: () => db,
      emailService: emailSpy,
      config: TEST_CONFIG,
      rateLimitEnabled: false,
    });
  });

  beforeEach(async () => {
    sentEmails.length = 0;
    await db.query('DELETE FROM otp_verifications');
    await db.query('DELETE FROM users');
  });

  after(async () => {
    await db.end();
  });

  it('1. registers successfully with a valid @anits.edu.in email and never leaks OTP or password', async () => {
    const res = await request(app).post('/api/auth/register').send(validStudent);
    assert.equal(res.status, 201);
    assert.equal(res.body.email, validStudent.email);
    assert.equal(sentEmails.length, 1);
    assert.match(sentEmails[0].otp, /^\d{6}$/);

    // OTP & password must NEVER appear in API response
    const rawBody = JSON.stringify(res.body);
    assert.ok(!rawBody.includes(sentEmails[0].otp));
    assert.ok(!rawBody.includes(validStudent.password));
    assert.ok(!rawBody.includes('password_hash'));
    assert.ok(!rawBody.includes('otp_hash'));

    // Verify password and OTP are stored hashed (not plaintext)
    const userRow = (await db.query('SELECT * FROM users WHERE email = $1', [validStudent.email])).rows[0];
    assert.equal(userRow.email_verified, false);
    assert.equal(userRow.account_status, 'PENDING');
    assert.equal(userRow.college_name, TEST_CONFIG.collegeName);
    assert.notEqual(userRow.password_hash, validStudent.password);
    assert.ok(userRow.password_hash.startsWith('$2b$') || userRow.password_hash.startsWith('$2a$'));

    const otpRow = (await db.query('SELECT * FROM otp_verifications WHERE user_id = $1', [userRow.id])).rows[0];
    assert.notEqual(otpRow.otp_hash, sentEmails[0].otp);
    assert.equal(otpRow.otp_hash.length, 64); // SHA-256 hex digest
  });

  it('2. rejects Gmail registration', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...validStudent, email: 'student@gmail.com' });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
    assert.equal(sentEmails.length, 0);
  });

  it('3. rejects Yahoo, Outlook, and other college emails', async () => {
    for (const email of [
      'student@yahoo.com',
      'student@outlook.com',
      'student@othercollege.edu.in',
      'student@sub.anits.edu.in',
      'student@anits.edu.in.evil.com',
    ]) {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ ...validStudent, email });
      assert.equal(res.status, 400, `Expected rejection for ${email}`);
      assert.equal(res.body.code, 'VALIDATION_ERROR');
    }
    assert.equal(sentEmails.length, 0);
  });

  it('4. rejects invalid email formats', async () => {
    for (const email of ['', 'not-an-email', 'a..b@anits.edu.in', 'user@anits@anits.edu.in', 'user name@anits.edu.in']) {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ ...validStudent, email });
      assert.equal(res.status, 400, `Expected rejection for "${email}"`);
    }
  });

  it('5. verifies the account with the correct OTP and activates the student', async () => {
    await request(app).post('/api/auth/register').send(validStudent);
    const otp = sentEmails[0].otp;

    const verifyRes = await request(app)
      .post('/api/auth/verify-otp')
      .send({ email: validStudent.email, otp });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.verified, true);

    const userRow = (await db.query('SELECT email_verified, account_status FROM users WHERE email = $1', [validStudent.email])).rows[0];
    assert.equal(userRow.email_verified, true);
    assert.equal(userRow.account_status, 'ACTIVE');
  });

  it('6. rejects an incorrect OTP and tracks remaining attempts', async () => {
    await request(app).post('/api/auth/register').send(validStudent);
    const wrongOtp = sentEmails[0].otp === '000000' ? '999999' : '000000';

    const verifyRes = await request(app)
      .post('/api/auth/verify-otp')
      .send({ email: validStudent.email, otp: wrongOtp });
    assert.equal(verifyRes.status, 400);
    assert.equal(verifyRes.body.code, 'INVALID_OTP');
    assert.equal(verifyRes.body.attemptsRemaining, 4);

    // Exhaust remaining attempts -> invalidates OTP with 429
    for (let i = 0; i < 3; i += 1) {
      await request(app).post('/api/auth/verify-otp').send({ email: validStudent.email, otp: wrongOtp });
    }
    const lastTry = await request(app)
      .post('/api/auth/verify-otp')
      .send({ email: validStudent.email, otp: wrongOtp });
    assert.equal(lastTry.status, 429);
    assert.equal(lastTry.body.code, 'OTP_MAX_ATTEMPTS');

    // Even the previously valid OTP must now fail
    const afterLock = await request(app)
      .post('/api/auth/verify-otp')
      .send({ email: validStudent.email, otp: sentEmails[0].otp });
    assert.equal(afterLock.status, 400);
  });

  it('7. rejects an expired OTP', async () => {
    await request(app).post('/api/auth/register').send(validStudent);
    const otp = sentEmails[0].otp;

    // Backdate expiry in DB to simulate elapsed 5+ minutes
    await db.query(`UPDATE otp_verifications SET expires_at = NOW() - INTERVAL '1 minute'`);

    const verifyRes = await request(app)
      .post('/api/auth/verify-otp')
      .send({ email: validStudent.email, otp });
    assert.equal(verifyRes.status, 400);
    assert.equal(verifyRes.body.code, 'OTP_EXPIRED');
  });

  it('8. enforces 60s resend cooldown, generates a new OTP, and invalidates the old OTP', async () => {
    await request(app).post('/api/auth/register').send(validStudent);
    const firstOtp = sentEmails[0].otp;

    // Immediate resend must hit cooldown
    const tooSoon = await request(app)
      .post('/api/auth/resend-otp')
      .send({ email: validStudent.email });
    assert.equal(tooSoon.status, 429);
    assert.equal(tooSoon.body.code, 'RESEND_COOLDOWN');
    assert.ok(tooSoon.body.retryAfterSeconds > 0);

    // Move last_sent_at back past cooldown
    await db.query(`UPDATE otp_verifications SET last_sent_at = NOW() - INTERVAL '65 seconds'`);

    const resendRes = await request(app)
      .post('/api/auth/resend-otp')
      .send({ email: validStudent.email });
    assert.equal(resendRes.status, 200);
    assert.equal(sentEmails.length, 2);
    const secondOtp = sentEmails[1].otp;

    // Old OTP must fail if different from new OTP
    if (firstOtp !== secondOtp) {
      const oldAttempt = await request(app)
        .post('/api/auth/verify-otp')
        .send({ email: validStudent.email, otp: firstOtp });
      assert.equal(oldAttempt.status, 400);
    }

    // New OTP must succeed
    const newAttempt = await request(app)
      .post('/api/auth/verify-otp')
      .send({ email: validStudent.email, otp: secondOtp });
    assert.equal(newAttempt.status, 200);
    assert.equal(newAttempt.body.verified, true);
  });

  it('9. blocks login for unverified accounts', async () => {
    await request(app).post('/api/auth/register').send(validStudent);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: validStudent.email, password: validStudent.password });
    assert.equal(loginRes.status, 403);
    assert.equal(loginRes.body.code, 'EMAIL_NOT_VERIFIED');
    assert.equal(loginRes.headers['set-cookie'], undefined);
  });

  it('10. allows verified student to log in, access /api/auth/me, and log out', async () => {
    await request(app).post('/api/auth/register').send(validStudent);
    await request(app)
      .post('/api/auth/verify-otp')
      .send({ email: validStudent.email, otp: sentEmails[0].otp });

    // Wrong password rejected
    const badLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: validStudent.email, password: 'WrongPassword!123' });
    assert.equal(badLogin.status, 401);

    // Valid login succeeds with HttpOnly cookie
    const agent = request.agent(app);
    const loginRes = await agent
      .post('/api/auth/login')
      .send({ email: validStudent.email, password: validStudent.password });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.email, validStudent.email);
    assert.equal(loginRes.body.user.emailVerified, true);
    assert.equal(loginRes.body.user.department, 'CSM');
    assert.equal(loginRes.body.user.admissionYear, 2025);
    assert.equal(loginRes.body.user.password_hash, undefined);

    const setCookie = loginRes.headers['set-cookie']?.join(';') || '';
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Lax'));

    // Protected route works with cookie
    const meRes = await agent.get('/api/auth/me');
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.email, validStudent.email);

    // Logout clears session cookie
    const logoutRes = await agent.post('/api/auth/logout');
    assert.equal(logoutRes.status, 200);

    const afterLogout = await agent.get('/api/auth/me');
    assert.equal(afterLogout.status, 401);
  });

  it('11. rejects duplicate email registration without exposing detailed account state', async () => {
    const first = await request(app).post('/api/auth/register').send(validStudent);
    assert.equal(first.status, 201);

    const second = await request(app).post('/api/auth/register').send(validStudent);
    assert.equal(second.status, 409);
    assert.equal(second.body.code, 'REGISTRATION_CONFLICT');
    assert.ok(!/already exists|already registered/i.test(second.body.error));
    assert.equal(sentEmails.length, 1);
  });

  it('12. rejects unauthenticated requests to protected /api/auth/me endpoint', async () => {
    const res = await request(app).get('/api/auth/me');
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'UNAUTHORIZED');
  });

  it('13. fails closed with 503 when SMTP is not configured (never fakes email delivery)', async () => {
    const unconfiguredApp = createApp({
      getDb: () => db,
      emailService: {
        isConfigured: () => false,
        async sendOtpEmail() {
          throw new Error('should not be called');
        },
      },
      config: TEST_CONFIG,
      rateLimitEnabled: false,
    });

    const res = await request(unconfiguredApp).post('/api/auth/register').send(validStudent);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'EMAIL_SERVICE_NOT_CONFIGURED');
  });

  it('14. rolls back user and OTP records when SMTP email delivery fails during registration', async () => {
    const failingApp = createApp({
      getDb: () => db,
      emailService: {
        isConfigured: () => true,
        async sendOtpEmail() {
          const err = new Error('Unable to send verification email right now. Please try again later.');
          err.code = 'EMAIL_DELIVERY_FAILED';
          err.statusCode = 502;
          throw err;
        },
      },
      config: TEST_CONFIG,
      rateLimitEnabled: false,
    });

    const res = await request(failingApp).post('/api/auth/register').send(validStudent);
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'EMAIL_DELIVERY_FAILED');

    // No orphaned unverified user or OTP row should remain after initial send failure
    const userCount = (await db.query('SELECT COUNT(*)::int AS cnt FROM users WHERE email = $1', [validStudent.email])).rows[0].cnt;
    const otpCount = (await db.query('SELECT COUNT(*)::int AS cnt FROM otp_verifications')).rows[0].cnt;
    assert.equal(userCount, 0);
    assert.equal(otpCount, 0);
  });

  it('15. invalidates newly generated OTP if resend email delivery fails', async () => {
    await request(app).post('/api/auth/register').send(validStudent);
    await db.query(`UPDATE otp_verifications SET last_sent_at = NOW() - INTERVAL '65 seconds'`);

    const failingResendApp = createApp({
      getDb: () => db,
      emailService: {
        isConfigured: () => true,
        async sendOtpEmail() {
          const err = new Error('Unable to send verification email right now. Please try again later.');
          err.code = 'EMAIL_DELIVERY_FAILED';
          err.statusCode = 502;
          throw err;
        },
      },
      config: TEST_CONFIG,
      rateLimitEnabled: false,
    });

    const res = await request(failingResendApp)
      .post('/api/auth/resend-otp')
      .send({ email: validStudent.email });
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'EMAIL_DELIVERY_FAILED');

    const activeOtps = (
      await db.query(
        'SELECT COUNT(*)::int AS cnt FROM otp_verifications WHERE verified_at IS NULL AND invalidated_at IS NULL'
      )
    ).rows[0].cnt;
    assert.equal(activeOtps, 0);
  });

  it('16. rejects invalid student names and numeric-only email name segments via backend API without creating accounts', async () => {
    for (const badName of ['.', '...', '   ', '12345', '---', '@#$%', 'Sai123', 'John_Doe', '..Sai', 'A']) {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ ...validStudent, fullName: badName });
      assert.equal(res.status, 400, `Expected 400 for fullName="${badName}"`);
      assert.equal(res.body.code, 'VALIDATION_ERROR');
      assert.equal(res.body.fieldErrors.fullName, STUDENT_NAME_ERROR);
    }

    const badEmailNameRes = await request(app)
      .post('/api/auth/register')
      .send({ ...validStudent, email: '12345.25.csm@anits.edu.in' });
    assert.equal(badEmailNameRes.status, 400);
    assert.equal(badEmailNameRes.body.fieldErrors.email, STUDENT_NAME_ERROR);

    const userCount = (await db.query('SELECT COUNT(*)::int AS cnt FROM users')).rows[0].cnt;
    assert.equal(userCount, 0);
    assert.equal(sentEmails.length, 0);
  });

  it('17. accepts valid punctuated/spaced names and trims surrounding whitespace before storing', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        ...validStudent,
        fullName: "  K. Mary-Jane O'Brien  ",
      });
    assert.equal(res.status, 201);
    const stored = (await db.query('SELECT full_name FROM users WHERE email = $1', [validStudent.email])).rows[0];
    assert.equal(stored.full_name, "K. Mary-Jane O'Brien");
  });

  it('18. overrides tampered department and admissionYear with email-extracted values and rejects malformed/unrecognized suffixes', async () => {
    const tampered = await request(app)
      .post('/api/auth/register')
      .send({
        ...validStudent,
        department: 'ECE',
        admissionYear: 2021,
      });
    assert.equal(tampered.status, 201);
    const stored = (
      await db.query('SELECT department, admission_year FROM users WHERE email = $1', [validStudent.email])
    ).rows[0];
    assert.equal(stored.department, 'CSM');
    assert.equal(stored.admission_year, 2025);

    for (const badEmail of [
      'student@anits.edu.in',
      'student.csm@anits.edu.in',
      'student.2025.csm@anits.edu.in',
      'student.25.xyz@anits.edu.in',
      'student.99.csm@anits.edu.in',
      'student.00.csm@anits.edu.in',
    ]) {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ ...validStudent, email: badEmail });
      assert.equal(res.status, 400, `Expected 400 for malformed/unrecognized email ${badEmail}`);
      assert.equal(res.body.code, 'VALIDATION_ERROR');
      assert.ok(res.body.fieldErrors.email, `Expected email error for ${badEmail}`);
    }
  });

  it('19. still allows existing accounts with legacy non-suffix @anits.edu.in emails to log in', async () => {
    const { hashPassword } = await import('../src/utils/crypto.js');
    const hash = await hashPassword('LegacyPass!2025');
    await db.query(
      `INSERT INTO users (full_name, email, password_hash, department, admission_year, email_verified, account_status)
       VALUES ($1, $2, $3, $4, $5, TRUE, 'ACTIVE')`,
      ['Legacy Student', 'legacy@anits.edu.in', hash, 'CSE', 2023]
    );

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'legacy@anits.edu.in', password: 'LegacyPass!2025' });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.email, 'legacy@anits.edu.in');
    assert.equal(loginRes.body.user.department, 'CSE');
    assert.equal(loginRes.body.user.admissionYear, 2023);
  });

  it('20. regression: korlaabhiram.25.csm@anits.edu.in parses to korlaabhiram/CSM/2025, overrides CSE/2024, and rejects "...."', async () => {
    const parsed = parseAnitsStudentEmail('  KorlaAbhiram.25.CSM@ANITS.EDU.IN  ');
    assert.deepEqual(parsed, {
      valid: true,
      email: 'korlaabhiram.25.csm@anits.edu.in',
      studentName: 'korlaabhiram',
      admissionYear: 2025,
      department: 'CSM',
      departmentName: 'Computer Science and Engineering (AI & ML)',
    });

    // Reject dots-only full name "...." and spaced dots/symbols/numbers/empty
    for (const invalidName of ['....', ' . . . . ', '123456', '!@#$%^', '', '   ']) {
      assert.equal(isValidStudentName(invalidName), false, `Expected invalid name: "${invalidName}"`);
      const badRes = await request(app).post('/api/auth/register').send({
        fullName: invalidName,
        email: 'korlaabhiram.25.csm@anits.edu.in',
        department: 'CSE',
        admissionYear: 2024,
        password: 'StrongPassword!2025',
        confirmPassword: 'StrongPassword!2025',
      });
      assert.equal(badRes.status, 400, `Expected 400 for fullName="${invalidName}"`);
      assert.equal(badRes.body.code, 'VALIDATION_ERROR');
      assert.equal(badRes.body.fieldErrors.fullName, STUDENT_NAME_ERROR);
    }

    // Valid registration overrides stale/spoofed CSE and 2024 with CSM and 2025
    const okRes = await request(app).post('/api/auth/register').send({
      fullName: 'korlaabhiram',
      email: '  KorlaAbhiram.25.CSM@ANITS.EDU.IN  ',
      department: 'CSE',
      admissionYear: 2024,
      password: 'StrongPassword!2025',
      confirmPassword: 'StrongPassword!2025',
    });
    assert.equal(okRes.status, 201);
    assert.equal(okRes.body.email, 'korlaabhiram.25.csm@anits.edu.in');

    const stored = (
      await db.query(
        'SELECT full_name, department, admission_year FROM users WHERE email = $1',
        ['korlaabhiram.25.csm@anits.edu.in']
      )
    ).rows[0];
    assert.equal(stored.full_name, 'korlaabhiram');
    assert.equal(stored.department, 'CSM');
    assert.equal(stored.admission_year, 2025);
  });
});
