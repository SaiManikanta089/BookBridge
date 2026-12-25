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

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');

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

    CREATE TABLE books (
      id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title                 VARCHAR(200) NOT NULL,
      genre                 VARCHAR(50) NOT NULL,
      condition             VARCHAR(30) NOT NULL,
      sharing_type          VARCHAR(10) NOT NULL,
      rental_price          NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
      rental_duration_days  INTEGER NULL,
      description           TEXT NULL,
      cover_image           TEXT NULL,
      cover_mime_type       VARCHAR(50) NULL,
      available_quantity    INTEGER NOT NULL DEFAULT 1,
      pickup_location       VARCHAR(200) NOT NULL,
      owner_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const { Pool } = mem.adapters.createPg();
  return new Pool();
}

describe('BookBridge Add Book / Upload Book API', () => {
  let db;
  let tempStorageDir;
  let storageService;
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

  async function seedUserAndLogin({ email, studentId, status = 'APPROVED' }) {
    const pw = 'BookPass!2025';
    const hash = await hashPassword(pw);
    const userRes = await db.query(
      `INSERT INTO users (full_name, email, password_hash, role, college_name, department, admission_year, email_verified, account_status)
       VALUES ($1, $2, $3, 'STUDENT', $4, 'CSM', 2025, TRUE, 'ACTIVE')
       RETURNING id`,
      [email.split('@')[0], email, hash, TEST_CONFIG.collegeName]
    );
    const userId = userRes.rows[0].id;

    if (studentId) {
      await db.query(
        `INSERT INTO student_verifications (
           user_id, student_id_number, student_id_normalized,
           document_storage_key, document_original_name,
           document_mime_type, document_size_bytes, verification_status
         )
         VALUES ($1, $2, $3, '00000000-0000-0000-0000-000000000001.png', 'id.png', 'image/png', 16, $4)`,
        [userId, studentId, studentId.toUpperCase(), status]
      );
    }

    const agent = request.agent(app);
    const loginRes = await agent.post('/api/auth/login').send({ email, password: pw });
    assert.equal(loginRes.status, 200);
    return { agent, userId };
  }

  before(async () => {
    db = createTestDatabase();
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bookbridge-books-'));
    TEST_CONFIG.storage.localDir = tempStorageDir;
    storageService = createLocalPrivateStorage({ baseDir: tempStorageDir });

    app = createApp({
      getDb: () => db,
      emailService: { isConfigured: () => true, async sendOtpEmail() {} },
      storageService,
      config: TEST_CONFIG,
      rateLimitEnabled: false,
    });
  });

  beforeEach(async () => {
    await db.query('DELETE FROM books');
    await db.query('DELETE FROM student_verifications');
    await db.query('DELETE FROM users');
  });

  after(async () => {
    await db.end();
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  });

  it('blocks unauthenticated and unapproved students from listing books', async () => {
    assert.equal((await request(app).post('/api/books').send({})).status, 401);

    const { agent: pendingAgent } = await seedUserAndLogin({
      email: 'pending.25.csm@anits.edu.in',
      studentId: 'ANITS-PEND-1',
      status: 'UNDER_REVIEW',
    });

    const blocked = await pendingAgent
      .post('/api/books')
      .field('title', 'Clean Code')
      .field('genre', 'Programming')
      .field('condition', 'Good')
      .field('sharingType', 'FREE')
      .field('pickupLocation', 'Central Library');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'VERIFICATION_REQUIRED');
  });

  it('creates a FREE book always enforcing price 0.00, null duration, and authenticated owner_id', async () => {
    const { agent, userId } = await seedUserAndLogin({
      email: 'owner.25.csm@anits.edu.in',
      studentId: 'ANITS-OWN-1',
    });

    const fakeOwnerId = crypto.randomUUID();
    const res = await agent
      .post('/api/books')
      .field('title', 'Operating System Concepts')
      .field('genre', 'Engineering')
      .field('condition', 'Like New')
      .field('sharingType', 'FREE')
      .field('rentalPrice', '99.99') // must be ignored/zeroed for FREE
      .field('rentalDurationDays', '14') // must be nulled for FREE
      .field('pickupLocation', 'CSM Block Ground Floor')
      .field('ownerId', fakeOwnerId); // must be ignored

    assert.equal(res.status, 201);
    assert.equal(res.body.book.sharingType, 'FREE');
    assert.equal(res.body.book.rentalPrice, '0.00');
    assert.equal(res.body.book.rentalDurationDays, null);
    assert.equal(res.body.book.availableQuantity, 1);
    assert.equal(res.body.book.ownerId, userId);
    assert.notEqual(res.body.book.ownerId, fakeOwnerId);
  });

  it('creates a RENT book with decimal price, duration, and validated PNG cover image', async () => {
    const { agent } = await seedUserAndLogin({
      email: 'renter.25.csm@anits.edu.in',
      studentId: 'ANITS-RENT-1',
    });

    const res = await agent
      .post('/api/books')
      .field('title', 'Introduction to Algorithms')
      .field('genre', 'Programming')
      .field('condition', 'Good')
      .field('sharingType', 'RENT')
      .field('rentalPrice', '50.5')
      .field('rentalDurationDays', '7')
      .field('availableQuantity', '2')
      .field('description', '3rd edition, clean pages.')
      .field('pickupLocation', 'Central Library Entrance')
      .attach('coverImage', VALID_PNG, { filename: 'clrs.png', contentType: 'image/png' });

    assert.equal(res.status, 201);
    assert.equal(res.body.book.sharingType, 'RENT');
    assert.equal(res.body.book.rentalPrice, '50.50');
    assert.equal(res.body.book.rentalDurationDays, 7);
    assert.equal(res.body.book.availableQuantity, 2);
    assert.equal(res.body.book.hasCoverImage, true);

    const coverRes = await agent.get(res.body.book.coverUrl);
    assert.equal(coverRes.status, 200);
    assert.equal(coverRes.headers['content-type'], 'image/png');
    assert.equal(coverRes.headers['x-content-type-options'], 'nosniff');
  });

  it('validates rental fields, required fields, and rejects PDF/oversized cover uploads', async () => {
    const { agent } = await seedUserAndLogin({
      email: 'val.25.csm@anits.edu.in',
      studentId: 'ANITS-VAL-1',
    });

    // RENT with price 0 must fail
    const zeroPrice = await agent
      .post('/api/books')
      .field('title', 'DBMS Book')
      .field('genre', 'Technology')
      .field('condition', 'Good')
      .field('sharingType', 'RENT')
      .field('rentalPrice', '0')
      .field('rentalDurationDays', '7')
      .field('pickupLocation', 'Library');
    assert.equal(zeroPrice.status, 400);

    // RENT with fractional days must fail
    const floatDays = await agent
      .post('/api/books')
      .field('title', 'DBMS Book')
      .field('genre', 'Technology')
      .field('condition', 'Good')
      .field('sharingType', 'RENT')
      .field('rentalPrice', '40')
      .field('rentalDurationDays', '7.5')
      .field('pickupLocation', 'Library');
    assert.equal(floatDays.status, 400);

    // Missing pickupLocation must fail
    const missingPickup = await agent
      .post('/api/books')
      .field('title', 'DBMS Book')
      .field('genre', 'Technology')
      .field('condition', 'Good')
      .field('sharingType', 'FREE');
    assert.equal(missingPickup.status, 400);

    // PDF cover image rejected (images only: JPG/JPEG/PNG)
    const pdfCover = await agent
      .post('/api/books')
      .field('title', 'DBMS Book')
      .field('genre', 'Technology')
      .field('condition', 'Good')
      .field('sharingType', 'FREE')
      .field('pickupLocation', 'Library')
      .attach('coverImage', VALID_PDF, { filename: 'cover.pdf', contentType: 'application/pdf' });
    assert.equal(pdfCover.status, 400);

    // Oversized > 5 MB cover image rejected
    const big = Buffer.alloc(5 * 1024 * 1024 + 50, 0x00);
    VALID_PNG.copy(big, 0);
    const bigCover = await agent
      .post('/api/books')
      .field('title', 'DBMS Book')
      .field('genre', 'Technology')
      .field('condition', 'Good')
      .field('sharingType', 'FREE')
      .field('pickupLocation', 'Library')
      .attach('coverImage', big, { filename: 'big.png', contentType: 'image/png' });
    assert.equal(bigCover.status, 413);
  });

  it('enforces owner-only edit and delete, and cleans up cover files on delete', async () => {
    const owner = await seedUserAndLogin({
      email: 'alice.25.csm@anits.edu.in',
      studentId: 'ANITS-ALICE-1',
    });
    const other = await seedUserAndLogin({
      email: 'bob.25.cse@anits.edu.in',
      studentId: 'ANITS-BOB-1',
    });

    const createRes = await owner.agent
      .post('/api/books')
      .field('title', 'Computer Networks')
      .field('genre', 'Engineering')
      .field('condition', 'Fair')
      .field('sharingType', 'RENT')
      .field('rentalPrice', '60')
      .field('rentalDurationDays', '10')
      .field('pickupLocation', 'Block A')
      .attach('coverImage', VALID_PNG, { filename: 'cn.png', contentType: 'image/png' });
    const bookId = createRes.body.book.id;

    // Non-owner cannot edit or delete
    const badEdit = await other.agent
      .put(`/api/books/${bookId}`)
      .field('title', 'Hacked')
      .field('genre', 'Other')
      .field('condition', 'Fair')
      .field('sharingType', 'FREE')
      .field('pickupLocation', 'Block Z');
    assert.equal(badEdit.status, 403);

    const badDelete = await other.agent.delete(`/api/books/${bookId}`);
    assert.equal(badDelete.status, 403);

    // Owner updates RENT -> FREE (price resets to 0.00, duration null)
    const editRes = await owner.agent
      .put(`/api/books/${bookId}`)
      .field('title', 'Computer Networks (Updated)')
      .field('genre', 'Engineering')
      .field('condition', 'Good')
      .field('sharingType', 'FREE')
      .field('pickupLocation', 'Central Library');
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.book.rentalPrice, '0.00');
    assert.equal(editRes.body.book.rentalDurationDays, null);

    // Confirm file exists before delete, removed after delete
    const row = (await db.query('SELECT cover_image FROM books WHERE id = $1', [bookId])).rows[0];
    assert.equal(await storageService.exists(row.cover_image, 'books'), true);

    const delRes = await owner.agent.delete(`/api/books/${bookId}`);
    assert.equal(delRes.status, 200);
    assert.equal(await storageService.exists(row.cover_image, 'books'), false);
  });
});
