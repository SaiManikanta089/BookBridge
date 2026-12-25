import { env } from '../config/env.js';
import { defaultEmailService } from '../services/emailService.js';

async function main() {
  if (!defaultEmailService.isConfigured()) {
    console.error('ERROR: SMTP is not fully configured in backend/.env.');
    process.exit(1);
  }

  const mode = env.smtp.secure ? 'SMTPS (implicit TLS)' : 'STARTTLS';
  console.log(`Verifying SMTP connection to ${env.smtp.host}:${env.smtp.port} (${mode})...`);

  try {
    await defaultEmailService.verify();
    console.log('SMTP verification: OK (connection & authentication succeeded).');
  } catch (err) {
    // Never log SMTP_USER, SMTP_PASS, or raw auth headers
    console.error(
      'SMTP verification FAILED:',
      err.code || err.name,
      err.responseCode ? `(SMTP ${err.responseCode})` : ''
    );
    if (err.responseCode === 535) {
      console.error('Hint: Gmail rejected the login. Ensure 2-Step Verification is enabled and SMTP_PASS is a valid 16-character App Password.');
    } else if (err.message) {
      console.error('Details:', err.message);
    }
    process.exitCode = 1;
  }
}

main();
