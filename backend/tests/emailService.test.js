import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildSafeSmtpErrorLog } from '../src/services/emailService.js';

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
