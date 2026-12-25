import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSafeBrevoErrorLog,
  buildSafeSmtpErrorLog,
  createBrevoEmailService,
  createEmailService,
} from '../src/services/emailService.js';

describe('SMTP safe error diagnostics', () => {
  it('captures EDNS diagnostic fields without leaking credentials or addresses', () => {
    const simulatedError = new Error('queryA ETIMEOUT smtp.gmail.com');
    simulatedError.code = 'EDNS';
    simulatedError.hostname = 'smtp.gmail.com';
    simulatedError.syscall = 'queryA';
    simulatedError.errno = -3007;
    simulatedError.command = 'CONN';
    simulatedError.response = 'sensitive-secret-pass-value-1234';

    const log = buildSafeSmtpErrorLog(simulatedError, {
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      user: 'sender-account@gmail.com',
      pass: 'super-secret-app-password',
      fromEmail: 'sender-account@gmail.com',
    });

    assert.deepEqual(log, {
      code: 'EDNS',
      hostname: 'smtp.gmail.com',
      syscall: 'queryA',
      errno: -3007,
      command: 'CONN',
      responseCode: null,
      port: 587,
      secure: false,
      hostLength: 14,
      hostIsExactGmail: true,
      hostHasQuotes: false,
      hostHasProtocol: false,
      fromMatchesUser: true,
    });

    const serialized = JSON.stringify(log);
    assert.ok(!serialized.includes('super-secret-app-password'));
    assert.ok(!serialized.includes('sender-account@gmail.com'));
    assert.ok(!serialized.includes('sensitive-secret-pass-value-1234'));
  });

  it('flags quoted, protocol-prefixed, or misspelled SMTP_HOST safely', () => {
    const log = buildSafeSmtpErrorLog(
      { code: 'EDNS', command: 'CONN' },
      {
        host: '"https://smpt.gmail.com"',
        port: 587,
        secure: false,
        user: 'a@gmail.com',
        fromEmail: 'b@gmail.com',
      }
    );

    assert.equal(log.hostIsExactGmail, false);
    assert.equal(log.hostHasQuotes, true);
    assert.equal(log.hostHasProtocol, true);
    assert.equal(log.fromMatchesUser, false);
  });
});

describe('Brevo Transactional Email HTTPS API', () => {
  const baseConfig = {
    isProduction: true,
    emailProvider: 'brevo',
    otpExpiryMinutes: 5,
    collegeName: 'Anil Neerukonda Institute of Technology and Sciences (ANITS)',
    brevo: {
      apiKey: 'xkeysib-mock-secret-key-never-logged',
      senderEmail: 'verified-sender@example.com',
      senderName: 'BookBridge ANITS',
    },
    smtp: { host: 'smtp.gmail.com', port: 587, secure: false, user: 'u', pass: 'p', fromEmail: 'u@x.com' },
  };

  it('sends branded OTP email via POST https://api.brevo.com/v3/smtp/email with api-key header', async () => {
    let capturedUrl = null;
    let capturedInit = null;

    const mockFetch = async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return { ok: true, status: 201, async json() { return { messageId: 'mock-id' }; } };
    };

    const svc = createBrevoEmailService(baseConfig, { fetchImpl: mockFetch });
    assert.equal(svc.providerName, 'brevo');
    assert.equal(svc.isConfigured(), true);

    await svc.sendOtpEmail({
      to: 'student.25.csm@anits.edu.in',
      fullName: 'Test Student',
      otp: '482910',
      expiryMinutes: 5,
    });

    assert.equal(capturedUrl, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(capturedInit.method, 'POST');
    assert.equal(capturedInit.headers['api-key'], 'xkeysib-mock-secret-key-never-logged');
    assert.equal(capturedInit.headers['Content-Type'], 'application/json');

    const body = JSON.parse(capturedInit.body);
    assert.deepEqual(body.sender, {
      name: 'BookBridge ANITS',
      email: 'verified-sender@example.com',
    });
    assert.deepEqual(body.to, [
      { email: 'student.25.csm@anits.edu.in', name: 'Test Student' },
    ]);
    assert.ok(body.subject.includes('482910'));
    assert.ok(body.htmlContent.includes('BookBridge'));
    assert.ok(body.htmlContent.includes('5 minutes'));
    assert.ok(body.textContent.includes('482910'));
  });

  it('throws 502 EMAIL_DELIVERY_FAILED on non-2xx API response and excludes secrets from logs', async () => {
    const mockFetch = async () => ({
      ok: false,
      status: 401,
      async json() {
        return { code: 'unauthorized', message: 'Key xkeysib-mock-secret-key-never-logged invalid' };
      },
    });

    const svc = createBrevoEmailService(baseConfig, { fetchImpl: mockFetch });
    await assert.rejects(
      () => svc.sendOtpEmail({ to: 's@anits.edu.in', fullName: 'S', otp: '123456' }),
      (err) => {
        assert.equal(err.code, 'EMAIL_DELIVERY_FAILED');
        assert.equal(err.statusCode, 502);
        return true;
      }
    );

    const safeLog = buildSafeBrevoErrorLog({
      status: 401,
      errorCode: 'unauthorized',
      brevoConfig: baseConfig.brevo,
    });
    const serialized = JSON.stringify(safeLog);
    assert.ok(!serialized.includes('xkeysib-mock-secret-key-never-logged'));
    assert.ok(!serialized.includes('verified-sender@example.com'));
  });

  it('throws 502 EMAIL_DELIVERY_FAILED on network/timeout error', async () => {
    const mockFetch = async () => {
      const e = new Error('fetch failed');
      e.code = 'ETIMEDOUT';
      throw e;
    };
    const svc = createBrevoEmailService(baseConfig, { fetchImpl: mockFetch });
    await assert.rejects(
      () => svc.sendOtpEmail({ to: 's@anits.edu.in', fullName: 'S', otp: '123456' }),
      (err) => err.code === 'EMAIL_DELIVERY_FAILED' && err.statusCode === 502
    );
  });

  it('fails closed with 503 when BREVO_API_KEY is missing', async () => {
    const svc = createBrevoEmailService({
      ...baseConfig,
      brevo: { apiKey: '', senderEmail: 'verified@example.com', senderName: 'BookBridge ANITS' },
    });
    assert.equal(svc.isConfigured(), false);
    await assert.rejects(
      () => svc.sendOtpEmail({ to: 's@anits.edu.in', fullName: 'S', otp: '123456' }),
      (err) => err.code === 'EMAIL_SERVICE_NOT_CONFIGURED' && err.statusCode === 503
    );
  });

  it('defaults to Brevo HTTPS API in production even when EMAIL_PROVIDER is unset', () => {
    const prodService = createEmailService({
      ...baseConfig,
      emailProvider: '',
      isProduction: true,
    });
    assert.equal(prodService.providerName, 'brevo');
  });
});
