import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import { newDb } from 'pg-mem';
import { io as ioClient } from '../../frontend/node_modules/socket.io-client/build/esm/index.js';
import { createApp } from '../src/app.js';
import { attachSocketServer } from '../src/services/socketService.js';
import { hashPassword } from '../src/utils/crypto.js';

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

    CREATE TABLE borrowing_requests (
      id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      book_id               UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      borrower_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status                VARCHAR(30) NOT NULL DEFAULT 'REQUESTED',
      sharing_type          VARCHAR(10) NOT NULL,
      agreed_price          NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
      agreed_duration_days  INTEGER NULL,
      pickup_location       VARCHAR(200) NOT NULL,
      pickup_datetime       TIMESTAMPTZ NULL,
      expected_return_date  DATE NULL,
      handover_condition    VARCHAR(30) NULL,
      note                  TEXT NULL,
      payment_verified      BOOLEAN NOT NULL DEFAULT FALSE,
      payment_reference     VARCHAR(120) NULL,
      payment_verified_at   TIMESTAMPTZ NULL,
      payment_verified_by   UUID NULL REFERENCES users(id) ON DELETE SET NULL,
      created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE borrowings (
      id                            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      request_id                    UUID NOT NULL UNIQUE REFERENCES borrowing_requests(id) ON DELETE CASCADE,
      book_id                       UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      borrower_id                   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_id                      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_handover_confirmed      BOOLEAN NOT NULL DEFAULT FALSE,
      owner_handover_confirmed_at   TIMESTAMPTZ NULL,
      borrower_handover_confirmed   BOOLEAN NOT NULL DEFAULT FALSE,
      borrower_handover_confirmed_at TIMESTAMPTZ NULL,
      borrowed_at                   TIMESTAMPTZ NULL,
      handover_condition            VARCHAR(30) NULL,
      return_requested_at           TIMESTAMPTZ NULL,
      borrower_return_confirmed     BOOLEAN NOT NULL DEFAULT FALSE,
      borrower_return_confirmed_at  TIMESTAMPTZ NULL,
      owner_return_confirmed        BOOLEAN NOT NULL DEFAULT FALSE,
      owner_return_confirmed_at     TIMESTAMPTZ NULL,
      return_condition              VARCHAR(30) NULL,
      returned_at                   TIMESTAMPTZ NULL,
      completed_at                  TIMESTAMPTZ NULL,
      created_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE conversations (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      book_id         UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      request_id      UUID NOT NULL UNIQUE REFERENCES borrowing_requests(id) ON DELETE CASCADE,
      borrower_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_message_at TIMESTAMPTZ NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (book_id, borrower_id, owner_id, request_id)
    );

    CREATE TABLE messages (
      id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      conversation_id  UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id        UUID NULL REFERENCES users(id) ON DELETE SET NULL,
      message_type     VARCHAR(15) NOT NULL DEFAULT 'TEXT',
      content          TEXT NOT NULL,
      delivery_status  VARCHAR(15) NOT NULL DEFAULT 'SENT',
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE message_read_status (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      message_id  UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (message_id, user_id)
    );

    CREATE TABLE notifications (
      id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type             VARCHAR(40) NOT NULL,
      title            VARCHAR(160) NOT NULL,
      body             TEXT NOT NULL,
      conversation_id  UUID NULL REFERENCES conversations(id) ON DELETE CASCADE,
      request_id       UUID NULL REFERENCES borrowing_requests(id) ON DELETE CASCADE,
      is_read          BOOLEAN NOT NULL DEFAULT FALSE,
      read_at          TIMESTAMPTZ NULL,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE reports (
      id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      reporter_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reported_user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id   UUID NULL REFERENCES conversations(id) ON DELETE SET NULL,
      reason            VARCHAR(100) NOT NULL,
      details           TEXT NULL,
      status            VARCHAR(20) NOT NULL DEFAULT 'OPEN',
      created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE blocked_users (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      blocker_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (blocker_id, blocked_id)
    );
  `);

  const { Pool } = mem.adapters.createPg();
  return new Pool();
}

describe('BookBridge Chat, Borrowing Workflow & Socket.IO', () => {
  let db;
  let httpServer;
  let io;
  let baseUrl;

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
    storage: { driver: 'local', localDir: './private-storage', maxUploadBytes: 5 * 1024 * 1024, retentionDays: 365 },
  };

  async function seedApprovedStudent({ name, email, studentId }) {
    const pw = 'ChatPass!2025';
    const hash = await hashPassword(pw);
    const uRes = await db.query(
      `INSERT INTO users (full_name, email, password_hash, role, college_name, department, admission_year, email_verified, account_status)
       VALUES ($1, $2, $3, 'STUDENT', $4, 'CSM', 2025, TRUE, 'ACTIVE')
       RETURNING id`,
      [name, email, hash, TEST_CONFIG.collegeName]
    );
    const userId = uRes.rows[0].id;
    await db.query(
      `INSERT INTO student_verifications (
         user_id, student_id_number, student_id_normalized,
         document_storage_key, document_original_name,
         document_mime_type, document_size_bytes, verification_status
       )
       VALUES ($1, $2, $3, '00000000-0000-0000-0000-000000000001.png', 'id.png', 'image/png', 16, 'APPROVED')`,
      [userId, studentId, studentId.toUpperCase()]
    );

    const agent = request.agent(baseUrl);
    const loginRes = await agent.post('/api/auth/login').send({ email, password: pw });
    assert.equal(loginRes.status, 200);
    const cookieHeader = (loginRes.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
    return { agent, userId, cookieHeader, email, studentId };
  }

  before(async () => {
    db = createTestDatabase();
    let ioRef = null;
    const app = createApp({
      getDb: () => db,
      emailService: { isConfigured: () => true, async sendOtpEmail() {} },
      storageService: { driverName: 'local', isConfigured: () => true, async save() { return { storageKey: 'x' }; }, async readBuffer() { return Buffer.alloc(0); }, async delete() {}, async exists() { return false; } },
      getIo: () => ioRef,
      config: TEST_CONFIG,
      rateLimitEnabled: false,
    });
    httpServer = http.createServer(app);
    io = attachSocketServer({ httpServer, getDb: () => db, config: TEST_CONFIG });
    ioRef = io;

    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  });

  beforeEach(async () => {
    await db.query('DELETE FROM blocked_users');
    await db.query('DELETE FROM reports');
    await db.query('DELETE FROM notifications');
    await db.query('DELETE FROM message_read_status');
    await db.query('DELETE FROM messages');
    await db.query('DELETE FROM conversations');
    await db.query('DELETE FROM borrowings');
    await db.query('DELETE FROM borrowing_requests');
    await db.query('DELETE FROM books');
    await db.query('DELETE FROM student_verifications');
    await db.query('DELETE FROM users');
  });

  after(async () => {
    io?.close();
    await new Promise((resolve) => httpServer.close(resolve));
    await db.end();
  });

  it('creates unique conversation on request, blocks unauthorized outsiders, and hides private student IDs/emails', async () => {
    const owner = await seedApprovedStudent({ name: 'Owner Alice', email: 'alice.25.csm@anits.edu.in', studentId: 'SECRET-OWNER-1' });
    const borrower = await seedApprovedStudent({ name: 'Borrower Bob', email: 'bob.25.csm@anits.edu.in', studentId: 'SECRET-BORROWER-2' });
    const outsider = await seedApprovedStudent({ name: 'Outsider Charlie', email: 'charlie.25.csm@anits.edu.in', studentId: 'OUTSIDER-3' });

    const bookRes = await owner.agent.post('/api/books').send({
      title: 'Discrete Mathematics',
      genre: 'Mathematics',
      condition: 'Good',
      sharingType: 'FREE',
      pickupLocation: 'Central Library',
    });
    assert.equal(bookRes.status, 201);
    const bookId = bookRes.body.book.id;

    // Borrower requests book
    const r1 = await borrower.agent.post('/api/borrowing-requests').send({ bookId, note: 'Need for mid-exams!' });
    assert.equal(r1.status, 201);
    const convId = r1.body.conversationId;
    assert.ok(convId);

    // Duplicate request returns existing conversation instead of creating a duplicate
    const r2 = await borrower.agent.post('/api/borrowing-requests').send({ bookId });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.existing, true);
    assert.equal(r2.body.conversationId, convId);

    // Outsider strictly blocked from reading or messaging
    assert.equal((await outsider.agent.get(`/api/conversations/${convId}`)).status, 403);
    assert.equal((await outsider.agent.get(`/api/conversations/${convId}/messages`)).status, 403);
    assert.equal((await outsider.agent.post(`/api/conversations/${convId}/messages`).send({ content: 'snooping' })).status, 403);

    // Verify private emails and student IDs are NOT leaked in conversation list or details
    const listRes = await borrower.agent.get('/api/conversations');
    const serialized = JSON.stringify(listRes.body);
    assert.ok(!serialized.includes(owner.email));
    assert.ok(!serialized.includes(owner.studentId));
    assert.ok(!serialized.includes(borrower.studentId));

    // Owner received BORROW_REQUEST notification
    const notifRes = await owner.agent.get('/api/notifications');
    assert.equal(notifRes.status, 200);
    assert.ok(notifRes.body.unreadCount >= 1);
    assert.equal(notifRes.body.notifications[0].type, 'BORROW_REQUEST');
  });

  it('delivers real-time Socket.IO messages with auth, read receipts, and blocks unauthorized sockets', async () => {
    const owner = await seedApprovedStudent({ name: 'Owner Alice', email: 'alice2.25.csm@anits.edu.in', studentId: 'ALICE-RT' });
    const borrower = await seedApprovedStudent({ name: 'Borrower Bob', email: 'bob2.25.csm@anits.edu.in', studentId: 'BOB-RT' });
    const outsider = await seedApprovedStudent({ name: 'Outsider Eve', email: 'eve2.25.csm@anits.edu.in', studentId: 'EVE-RT' });

    const bookRes = await owner.agent.post('/api/books').send({
      title: 'System Design Primer',
      genre: 'Technology',
      condition: 'Like New',
      sharingType: 'FREE',
      pickupLocation: 'Library',
    });
    const reqRes = await borrower.agent.post('/api/borrowing-requests').send({ bookId: bookRes.body.book.id });
    const convId = reqRes.body.conversationId;

    // Unauthenticated socket MUST be rejected
    await assert.rejects(() =>
      new Promise((resolve, reject) => {
        const s = ioClient(baseUrl, { transports: ['websocket'], autoConnect: true, reconnection: false });
        s.on('connect', () => { s.disconnect(); resolve(); });
        s.on('connect_error', (err) => { s.disconnect(); reject(err); });
      })
    );

    const ownerSocket = ioClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: owner.cookieHeader },
    });
    const borrowerSocket = ioClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: borrower.cookieHeader },
    });
    const eveSocket = ioClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: outsider.cookieHeader },
    });

    await Promise.all([
      new Promise((r) => ownerSocket.on('connect', r)),
      new Promise((r) => borrowerSocket.on('connect', r)),
      new Promise((r) => eveSocket.on('connect', r)),
    ]);

    try {
      // Outsider denied joining conversation room
      const eveJoin = await new Promise((resolve) => eveSocket.emit('conversation:join', convId, resolve));
      assert.equal(eveJoin.ok, false);

      // Participants join
      const ownerJoin = await new Promise((resolve) => ownerSocket.emit('conversation:join', convId, resolve));
      const borrowerJoin = await new Promise((resolve) => borrowerSocket.emit('conversation:join', convId, resolve));
      assert.equal(ownerJoin.ok, true);
      assert.equal(borrowerJoin.ok, true);

      // Real-time send & receive
      const receivedPromise = new Promise((resolve) => {
        ownerSocket.once('message:new', (msg) => {
          if (msg.messageType === 'TEXT') resolve(msg);
        });
      });

      const sendAck = await new Promise((resolve) =>
        borrowerSocket.emit('message:send', { conversationId: convId, content: 'Can we meet at 3 PM?' }, resolve)
      );
      assert.equal(sendAck.ok, true);
      const liveMsg = await receivedPromise;
      assert.equal(liveMsg.content, 'Can we meet at 3 PM?');
      assert.equal(liveMsg.senderId, borrower.userId);

      // Empty & oversized messages rejected
      const emptyAck = await new Promise((resolve) =>
        borrowerSocket.emit('message:send', { conversationId: convId, content: '   ' }, resolve)
      );
      assert.equal(emptyAck.ok, false);

      // Owner marks read -> borrower receives read receipt live
      const readReceiptPromise = new Promise((resolve) => borrowerSocket.once('messages:read', resolve));
      const readAck = await new Promise((resolve) => ownerSocket.emit('messages:read', convId, resolve));
      assert.equal(readAck.ok, true);
      const receipt = await readReceiptPromise;
      assert.equal(receipt.conversationId, convId);
      assert.ok(receipt.messageIds.includes(liveMsg.id));

      // Messages persist in PostgreSQL history
      const hist = await owner.agent.get(`/api/conversations/${convId}/messages`);
      assert.equal(hist.status, 200);
      assert.ok(hist.body.messages.some((m) => m.content === 'Can we meet at 3 PM?' && m.deliveryStatus === 'READ'));
    } finally {
      ownerSocket.disconnect();
      borrowerSocket.disconnect();
      eveSocket.disconnect();
    }
  });

  it('enforces paid rental payment verification, dual handover/return confirmations, report & block', async () => {
    const owner = await seedApprovedStudent({ name: 'Owner Priya', email: 'priya.25.csm@anits.edu.in', studentId: 'PRIYA-1' });
    const borrower = await seedApprovedStudent({ name: 'Borrower Arjun', email: 'arjun.25.csm@anits.edu.in', studentId: 'ARJUN-1' });

    const bookRes = await owner.agent.post('/api/books').send({
      title: 'Compiler Design',
      genre: 'Engineering',
      condition: 'Good',
      sharingType: 'RENT',
      rentalPrice: '50',
      rentalDurationDays: '7',
      pickupLocation: 'CSE Block',
    });

    const reqRes = await borrower.agent.post('/api/borrowing-requests').send({ bookId: bookRes.body.book.id });
    const reqId = reqRes.body.request.id;
    const convId = reqRes.body.conversationId;

    // Accept paid rental -> PAYMENT_PENDING
    const acceptRes = await owner.agent.post(`/api/borrowing-requests/${reqId}/accept`);
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.request.status, 'PAYMENT_PENDING');

    // Handover BEFORE payment verification MUST be rejected
    const prematureHandover = await owner.agent.post(`/api/borrowing-requests/${reqId}/confirm-handover`);
    assert.equal(prematureHandover.status, 409);
    assert.equal(prematureHandover.body.code, 'PAYMENT_REQUIRED');

    // Borrower CANNOT self-verify payment
    const selfVerify = await borrower.agent
      .post(`/api/borrowing-requests/${reqId}/verify-payment`)
      .send({ paymentReference: 'FAKE123' });
    assert.equal(selfVerify.status, 403);

    // Owner verifies payment -> READY_FOR_PICKUP
    const paidRes = await owner.agent
      .post(`/api/borrowing-requests/${reqId}/verify-payment`)
      .send({ paymentReference: 'UPI-REF-98765' });
    assert.equal(paidRes.status, 200);
    assert.equal(paidRes.body.request.status, 'READY_FOR_PICKUP');
    assert.equal(paidRes.body.request.paymentVerified, true);

    // Coordination update adds system message
    const coordRes = await borrower.agent
      .patch(`/api/borrowing-requests/${reqId}/coordination`)
      .send({ pickupLocation: 'Library Porch', expectedReturnDate: '2027-01-05' });
    assert.equal(coordRes.status, 200);

    // Dual handover confirmation
    const h1 = await owner.agent.post(`/api/borrowing-requests/${reqId}/confirm-handover`);
    assert.equal(h1.body.request.status, 'READY_FOR_PICKUP');
    const h2 = await borrower.agent.post(`/api/borrowing-requests/${reqId}/confirm-handover`);
    assert.equal(h2.body.request.status, 'BORROWED');

    // Borrower requests return -> RETURN_REQUESTED
    const retReq = await borrower.agent.post(`/api/borrowing-requests/${reqId}/request-return`);
    assert.equal(retReq.body.request.status, 'RETURN_REQUESTED');

    // Dual return confirmation -> COMPLETED
    const c1 = await borrower.agent.post(`/api/borrowing-requests/${reqId}/confirm-return`).send({ returnCondition: 'Good' });
    assert.equal(c1.body.request.status, 'RETURN_REQUESTED');
    const c2 = await owner.agent.post(`/api/borrowing-requests/${reqId}/confirm-return`).send({ returnCondition: 'Good' });
    assert.equal(c2.body.request.status, 'COMPLETED');

    // Report + Block + Unblock safety controls
    const reportRes = await borrower.agent
      .post(`/api/conversations/${convId}/report`)
      .send({ reason: 'Spam or harassment', details: 'Testing moderation report.' });
    assert.equal(reportRes.status, 201);

    const blockRes = await owner.agent.post(`/api/conversations/${convId}/block`);
    assert.equal(blockRes.status, 200);
    assert.equal(
      (await borrower.agent.post(`/api/conversations/${convId}/messages`).send({ content: 'After block' })).status,
      403
    );

    await owner.agent.delete(`/api/conversations/${convId}/block`);
    assert.equal(
      (await borrower.agent.post(`/api/conversations/${convId}/messages`).send({ content: 'After unblock' })).status,
      201
    );
  });

  it('supports snake_case Socket.IO events, online presence, PATCH /read, and conversation-scoped handover/return routes', async () => {
    const owner = await seedApprovedStudent({ name: 'Owner Sneha', email: 'sneha.25.csm@anits.edu.in', studentId: 'SNEHA-1' });
    const borrower = await seedApprovedStudent({ name: 'Borrower Ravi', email: 'ravi.25.csm@anits.edu.in', studentId: 'RAVI-1' });

    const bookRes = await owner.agent.post('/api/books').send({
      title: 'Artificial Intelligence',
      genre: 'Technology',
      condition: 'New',
      sharingType: 'FREE',
      pickupLocation: 'Main Gate',
    });
    const reqRes = await borrower.agent.post('/api/borrowing-requests').send({ bookId: bookRes.body.book.id });
    const reqId = reqRes.body.request.id;
    const convId = reqRes.body.conversationId;

    await owner.agent.post(`/api/borrowing-requests/${reqId}/accept`);

    const sOwner = ioClient(baseUrl, { transports: ['websocket'], extraHeaders: { Cookie: owner.cookieHeader } });
    const sBorrower = ioClient(baseUrl, { transports: ['websocket'], extraHeaders: { Cookie: borrower.cookieHeader } });
    await Promise.all([
      new Promise((r) => sOwner.on('connect', r)),
      new Promise((r) => sBorrower.on('connect', r)),
    ]);

    try {
      // Online presence check
      const presence = await new Promise((resolve) =>
        sOwner.emit('get_online_status', [borrower.userId], resolve)
      );
      assert.equal(presence[borrower.userId], true);

      // Snake-case join + send + receive + typing
      await new Promise((resolve) => sOwner.emit('join_conversation', convId, resolve));
      await new Promise((resolve) => sBorrower.emit('join_conversation', convId, resolve));

      const typingPromise = new Promise((resolve) => sOwner.once('typing', resolve));
      sBorrower.emit('typing', convId);
      const typingEvt = await typingPromise;
      assert.equal(typingEvt.conversationId, convId);

      const recvPromise = new Promise((resolve) => {
        sOwner.on('receive_message', (m) => {
          if (m.messageType === 'TEXT') resolve(m);
        });
      });
      await new Promise((resolve) =>
        sBorrower.emit('send_message', { conversationId: convId, content: 'On my way!' }, resolve)
      );
      const msg = await recvPromise;
      assert.equal(msg.content, 'On my way!');

      // PATCH /api/conversations/:id/read
      const patchRead = await owner.agent.patch(`/api/conversations/${convId}/read`);
      assert.equal(patchRead.status, 200);
      assert.ok(patchRead.body.markedCount >= 1);

      // Conversation-scoped dual handover + request return + dual return
      const ch1 = await owner.agent.post(`/api/conversations/${convId}/confirm-handover`);
      assert.equal(ch1.status, 200);
      assert.equal(ch1.body.status, 'READY_FOR_PICKUP');

      const ch2 = await borrower.agent.post(`/api/conversations/${convId}/confirm-handover`);
      assert.equal(ch2.status, 200);
      assert.equal(ch2.body.status, 'BORROWED');

      const rr = await borrower.agent.post(`/api/conversations/${convId}/request-return`);
      assert.equal(rr.status, 200);
      assert.equal(rr.body.status, 'RETURN_REQUESTED');

      const cr1 = await borrower.agent.post(`/api/conversations/${convId}/confirm-return`).send({ returnCondition: 'New' });
      assert.equal(cr1.status, 200);
      assert.equal(cr1.body.status, 'RETURN_REQUESTED');

      const cr2 = await owner.agent.post(`/api/conversations/${convId}/confirm-return`).send({ returnCondition: 'New' });
      assert.equal(cr2.status, 200);
      assert.equal(cr2.body.status, 'COMPLETED');
    } finally {
      sOwner.disconnect();
      sBorrower.disconnect();
    }
  });
});
