import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { newDb } from 'pg-mem';
import { createApp } from '../src/app.js';
import {
  createStorageService,
  createSupabasePrivateStorage,
} from '../src/services/storageService.js';
import { hashPassword } from '../src/utils/crypto.js';

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

/**
 * In-memory fake matching the `@supabase/supabase-js` Storage API surface
 * so we can test upload confirmation, failure handling, private downloads,
 * deletions, and RBAC without touching any live Supabase bucket.
 */
function createFakeSupabaseClient({ failUpload = false } = {}) {
  const objects = new Map(); // `${bucket}:${path}` -> { buffer, contentType }
  const calls = [];

  return {
    objects,
    calls,
    storage: {
      from(bucket) {
        return {
          async upload(key, buffer, options) {
            calls.push({ op: 'upload', bucket, key, contentType: options?.contentType, upsert: options?.upsert });
            if (failUpload) {
              return { data: null, error: { statusCode: '500', message: 'Supabase write error' } };
            }
            objects.set(`${bucket}:${key}`, { buffer: Buffer.from(buffer), contentType: options?.contentType });
            return { data: { path: key }, error: null };
          },
          async download(key) {
            calls.push({ op: 'download', bucket, key });
            const item = objects.get(`${bucket}:${key}`);
            if (!item) {
              return { data: null, error: { statusCode: '404', message: 'Object not found' } };
            }
            return {
              data: {
                async arrayBuffer() {
                  return item.buffer.buffer.slice(item.buffer.byteOffset, item.buffer.byteOffset + item.buffer.byteLength);
                },
              },
              error: null,
            };
          },
          async remove(keys) {
            calls.push({ op: 'remove', bucket, keys });
            for (const key of keys) {
              objects.delete(`${bucket}:${key}`);
            }
            return { data: keys.map((name) => ({ name })), error: null };
          },
          async list(folder, opts) {
            calls.push({ op: 'list', bucket, folder, opts });
            const items = [];
            for (const k of objects.keys()) {
              const prefix = `${bucket}:${folder}/`;
              if (k.startsWith(prefix)) {
                const name = k.slice(prefix.length);
                if (!opts?.search || name.includes(opts.search)) {
                  items.push({ name });
                }
              }
            }
            return { data: items, error: null };
          },
        };
      },
    },
  };
}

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

describe('Supabase Private Storage Integration', () => {
  let db;
  let fakeClient;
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
    smtp: { host: 'x', port: 587, secure: false, user: 'x', pass: 'x', fromName: 'x', fromEmail: 'x@x.com' },
    storage: {
      driver: 'supabase',
      maxUploadBytes: 5 * 1024 * 1024,
      retentionDays: 365,
      supabaseUrl: 'https://test-project.supabase.co',
      supabaseServiceRoleKey: 'test-service-role-key-never-exposed',
      supabaseBucket: 'student-verifications',
    },
  };

  async function seedAndLogin({ name, email, role = 'STUDENT' }) {
    const pw = 'StrongPass!2025';
    const hash = await hashPassword(pw);
    await db.query(
      `INSERT INTO users (full_name, email, password_hash, role, college_name, department, admission_year, email_verified, account_status)
       VALUES ($1, $2, $3, $4, $5, 'CSM', 2025, TRUE, 'ACTIVE')`,
      [name, email, hash, role, TEST_CONFIG.collegeName]
    );
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({ email, password: pw });
    assert.equal(res.status, 200);
    return agent;
  }

  before(() => {
    db = createTestDatabase();
    fakeClient = createFakeSupabaseClient();
    const storageService = createSupabasePrivateStorage({
      supabaseUrl: TEST_CONFIG.storage.supabaseUrl,
      serviceRoleKey: TEST_CONFIG.storage.supabaseServiceRoleKey,
      bucketName: 'student-verifications',
      client: fakeClient,
    });
    app = createApp({
      getDb: () => db,
      emailService: { isConfigured: () => true, async sendOtpEmail() {} },
      storageService,
      config: TEST_CONFIG,
      rateLimitEnabled: false,
    });
  });

  beforeEach(async () => {
    fakeClient.objects.clear();
    fakeClient.calls.length = 0;
    await db.query('DELETE FROM verification_audit_logs');
    await db.query('DELETE FROM student_verifications');
    await db.query('DELETE FROM users');
  });

  after(async () => {
    await db.end();
  });

  it('uploads student ID to private student-verifications bucket and supports authorized ADMIN/SUPER_ADMIN preview with audit log', async () => {
    const student = await seedAndLogin({ name: 'Student One', email: 's1.25.csm@anits.edu.in', role: 'STUDENT' });
    const otherStudent = await seedAndLogin({ name: 'Student Two', email: 's2.25.csm@anits.edu.in', role: 'STUDENT' });
    const superAdmin = await seedAndLogin({ name: 'Super Admin', email: 'superadmin@anits.edu.in', role: 'SUPER_ADMIN' });

    const submitRes = await student
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'ANITS-SB-001')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PNG, { filename: 'id-front.png', contentType: 'image/png' });
    assert.equal(submitRes.status, 201);
    const verificationId = submitRes.body.verification.id;

    // Never expose service role key or storage URLs in API responses
    const serialized = JSON.stringify(submitRes.body);
    assert.ok(!serialized.includes('test-service-role-key-never-exposed'));
    assert.ok(!serialized.includes('supabase.co'));

    // Confirm Supabase upload used private bucket, upsert: false, validated MIME
    const uploadCall = fakeClient.calls.find((c) => c.op === 'upload');
    assert.ok(uploadCall);
    assert.equal(uploadCall.bucket, 'student-verifications');
    assert.equal(uploadCall.contentType, 'image/png');
    assert.equal(uploadCall.upsert, false);
    assert.ok(uploadCall.key.startsWith('verifications/'));

    // Unauthorized access blocked (unauthenticated -> 401, other student -> 403)
    assert.equal((await request(app).get(`/api/admin/verifications/${verificationId}/document`)).status, 401);
    assert.equal((await otherStudent.get(`/api/admin/verifications/${verificationId}/document`)).status, 403);
    assert.equal((await student.get(`/api/admin/verifications/${verificationId}/document`)).status, 403);

    // Owner preview works
    const ownerPreview = await student.get('/api/student-verification/document');
    assert.equal(ownerPreview.status, 200);
    assert.equal(ownerPreview.headers['content-type'], 'image/png');
    assert.equal(ownerPreview.headers['x-content-type-options'], 'nosniff');
    assert.ok(ownerPreview.headers['cache-control'].includes('no-store'));

    // SUPER_ADMIN preview works, allows configured frontend origin framing (PDFs), and records DOCUMENT_VIEWED audit log
    const adminPreview = await superAdmin.get(`/api/admin/verifications/${verificationId}/document`);
    assert.equal(adminPreview.status, 200);
    assert.equal(adminPreview.headers['content-type'], 'image/png');
    assert.equal(adminPreview.headers['x-frame-options'], undefined);
    assert.equal(
      adminPreview.headers['content-security-policy'],
      "frame-ancestors 'self' http://localhost:5173"
    );
    assert.ok(adminPreview.headers['cache-control'].includes('no-store'));

    const logsRes = await superAdmin.get('/api/admin/verification-audit-logs');
    assert.equal(logsRes.status, 200);
    assert.ok(logsRes.body.logs.some((l) => l.action === 'DOCUMENT_VIEWED'));
  });

  it('serves uploaded PDF ID cards inline with cross-origin frame-ancestors allowed only for configured frontend origins', async () => {
    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
    const student = await seedAndLogin({ name: 'Pdf Student', email: 'pdf.25.csm@anits.edu.in', role: 'STUDENT' });
    const admin = await seedAndLogin({ name: 'Pdf Admin', email: 'pdfadmin@anits.edu.in', role: 'ADMIN' });

    const submitRes = await student
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'ANITS-PDF-001')
      .field('consentAccepted', 'true')
      .attach('idDocument', validPdf, { filename: 'idcard.pdf', contentType: 'application/pdf' });
    assert.equal(submitRes.status, 201);
    const verificationId = submitRes.body.verification.id;

    const preview = await admin.get(`/api/admin/verifications/${verificationId}/document?kind=primary`);
    assert.equal(preview.status, 200);
    assert.equal(preview.headers['content-type'], 'application/pdf');
    assert.match(preview.headers['content-disposition'], /^inline;/);
    assert.equal(preview.headers['x-frame-options'], undefined);
    assert.equal(
      preview.headers['content-security-policy'],
      "frame-ancestors 'self' http://localhost:5173"
    );
  });

  it('does NOT mark upload successful or create DB record when Supabase upload fails', async () => {
    const failingClient = createFakeSupabaseClient({ failUpload: true });
    const failingStorage = createSupabasePrivateStorage({
      supabaseUrl: TEST_CONFIG.storage.supabaseUrl,
      serviceRoleKey: TEST_CONFIG.storage.supabaseServiceRoleKey,
      bucketName: 'student-verifications',
      client: failingClient,
    });
    const failApp = createApp({
      getDb: () => db,
      emailService: { isConfigured: () => true, async sendOtpEmail() {} },
      storageService: failingStorage,
      config: TEST_CONFIG,
      rateLimitEnabled: false,
    });

    const pw = 'StrongPass!2025';
    const hash = await hashPassword(pw);
    await db.query(
      `INSERT INTO users (full_name, email, password_hash, role, college_name, department, admission_year, email_verified, account_status)
       VALUES ('Fail Student', 'fail.25.csm@anits.edu.in', $1, 'STUDENT', $2, 'CSM', 2025, TRUE, 'ACTIVE')`,
      [hash, TEST_CONFIG.collegeName]
    );
    const agent = request.agent(failApp);
    await agent.post('/api/auth/login').send({ email: 'fail.25.csm@anits.edu.in', password: pw });

    const res = await agent
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'ANITS-FAIL-1')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PNG, { filename: 'id.png', contentType: 'image/png' });
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'STORAGE_UPLOAD_FAILED');

    const dbCount = (await db.query('SELECT COUNT(*)::int AS cnt FROM student_verifications')).rows[0].cnt;
    assert.equal(dbCount, 0);
  });

  it('fails closed with 503 when STORAGE_DRIVER=supabase is missing required credentials', async () => {
    const unconfiguredStorage = createStorageService({
      storage: {
        driver: 'supabase',
        supabaseUrl: '',
        supabaseServiceRoleKey: '',
        supabaseBucket: 'student-verifications',
      },
    });
    assert.equal(unconfiguredStorage.driverName, 'supabase');
    assert.equal(unconfiguredStorage.isConfigured(), false);
    assert.deepEqual(unconfiguredStorage.getConfigStatus(), {
      hasSupabaseUrl: false,
      hasServiceRoleKey: false,
      hasBucket: true,
    });

    const uncfgApp = createApp({
      getDb: () => db,
      emailService: { isConfigured: () => true, async sendOtpEmail() {} },
      storageService: unconfiguredStorage,
      config: TEST_CONFIG,
      rateLimitEnabled: false,
    });

    const pw = 'StrongPass!2025';
    const hash = await hashPassword(pw);
    await db.query(
      `INSERT INTO users (full_name, email, password_hash, role, college_name, department, admission_year, email_verified, account_status)
       VALUES ('Unconfigured Student', 'uncfg.25.csm@anits.edu.in', $1, 'STUDENT', $2, 'CSM', 2025, TRUE, 'ACTIVE')`,
      [hash, TEST_CONFIG.collegeName]
    );
    const agent = request.agent(uncfgApp);
    await agent.post('/api/auth/login').send({ email: 'uncfg.25.csm@anits.edu.in', password: pw });

    const res = await agent
      .post('/api/student-verification/submit')
      .field('studentIdNumber', 'ANITS-UNCFG-1')
      .field('consentAccepted', 'true')
      .attach('idDocument', VALID_PNG, { filename: 'id.png', contentType: 'image/png' });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'STORAGE_NOT_CONFIGURED');
  });
});
