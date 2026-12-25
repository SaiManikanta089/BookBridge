import nodemailer from 'nodemailer';
import { env, isSmtpConfigured } from '../config/env.js';

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildOtpEmailTemplate({ fullName, otp, expiryMinutes, collegeName }) {
  const safeName = escapeHtml(fullName || 'Student');
  const safeCollege = escapeHtml(collegeName);
  const spacedOtp = otp.split('').join(' ');

  const subject = `${otp} is your BookBridge verification code`;

  const text = [
    `Hello ${fullName || 'Student'},`,
    '',
    `Welcome to BookBridge — the student platform exclusively for ${collegeName}.`,
    '',
    `Your 6-digit email verification code is: ${otp}`,
    '',
    `This code expires in ${expiryMinutes} minutes. Do not share this code with anyone.`,
    '',
    'If you did not create a BookBridge account, you can safely ignore this email.',
    '',
    '— BookBridge Team',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Verify your BookBridge account</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 20px rgba(15,23,42,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#0f172a 0%,#312e81 100%);padding:28px 32px;text-align:left;">
              <div style="font-size:22px;font-weight:700;letter-spacing:-0.02em;color:#ffffff;">BookBridge</div>
              <div style="font-size:12px;color:#c7d2fe;margin-top:4px;letter-spacing:0.04em;text-transform:uppercase;">ANITS Student Verification</div>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a;">Verify your college email</h1>
              <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">
                Hello <strong>${safeName}</strong>,
              </p>
              <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#334155;">
                Thank you for registering on <strong>BookBridge</strong>, exclusively for students of ${safeCollege}. Use the one-time verification code below to activate your student account:
              </p>
              <div style="background-color:#f8fafc;border:1px solid #c7d2fe;border-radius:12px;padding:22px 16px;text-align:center;margin:0 0 24px;">
                <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.12em;color:#4338ca;margin-bottom:8px;">One-Time Verification Code</div>
                <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:34px;font-weight:700;letter-spacing:0.22em;color:#0f172a;" aria-label="Verification code ${otp}">${spacedOtp}</div>
              </div>
              <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">
                This code will expire in <strong>${expiryMinutes} minutes</strong>. For your security, never share this code with anyone—BookBridge will never ask for it over chat or phone.
              </p>
              <p style="margin:0;font-size:13px;line-height:1.6;color:#64748b;">
                If you didn&rsquo;t request this verification, you can safely ignore this email.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;text-align:center;">
              BookBridge &middot; ${safeCollege}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}

export function buildSafeSmtpErrorLog(err, smtpConfig = {}) {
  const rawHost = String(smtpConfig.host || '');
  const trimmedHost = rawHost.trim();
  return {
    code: err?.code || err?.name || 'UNKNOWN',
    hostname: err?.hostname || null,
    syscall: err?.syscall || null,
    errno: err?.errno ?? null,
    command: err?.command || null,
    responseCode: err?.responseCode || null,
    port: smtpConfig.port || null,
    secure: Boolean(smtpConfig.secure),
    hostLength: trimmedHost.length,
    hostIsExactGmail: trimmedHost === 'smtp.gmail.com',
    hostHasQuotes: /^['"]|['"]$/.test(trimmedHost),
    hostHasProtocol: trimmedHost.includes('://'),
    fromMatchesUser: Boolean(
      smtpConfig.fromEmail &&
        smtpConfig.user &&
        smtpConfig.fromEmail.toLowerCase() === smtpConfig.user.toLowerCase()
    ),
  };
}

export function createEmailService(config = env) {
  let cachedTransporter = null;

  function getTransporter() {
    if (!isSmtpConfigured(config.smtp)) {
      const error = new Error(
        'Email verification service is not configured yet. Please configure SMTP credentials in backend/.env.'
      );
      error.code = 'EMAIL_SERVICE_NOT_CONFIGURED';
      error.statusCode = 503;
      throw error;
    }

    if (!cachedTransporter) {
      cachedTransporter = nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        secure: config.smtp.secure,
        // Enforce STARTTLS upgrade on submission port 587 so credentials never travel in plaintext
        requireTLS: config.smtp.port === 587 && !config.smtp.secure,
        auth: {
          user: config.smtp.user,
          pass: config.smtp.pass,
        },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      });
    }

    return cachedTransporter;
  }

  return {
    isConfigured: () => isSmtpConfigured(config.smtp),
    async verify() {
      const transporter = getTransporter();
      return transporter.verify();
    },
    async sendOtpEmail({ to, fullName, otp, expiryMinutes = config.otpExpiryMinutes }) {
      const transporter = getTransporter();
      const { subject, text, html } = buildOtpEmailTemplate({
        fullName,
        otp,
        expiryMinutes,
        collegeName: config.collegeName,
      });

      const fromAddress = `"${config.smtp.fromName.replaceAll('"', '')}" <${config.smtp.fromEmail}>`;

      try {
        await transporter.sendMail({
          from: fromAddress,
          to,
          subject,
          text,
          html,
        });
      } catch (err) {
        // Safe structured diagnostic log: NEVER logs OTP, password, JWT, SMTP_USER, or recipient email
        console.error(
          'SMTP email delivery failed:',
          JSON.stringify(buildSafeSmtpErrorLog(err, config.smtp))
        );

        const deliveryError = new Error(
          'Unable to send verification email right now. Please try again later.'
        );
        deliveryError.code = 'EMAIL_DELIVERY_FAILED';
        deliveryError.statusCode = 502;
        throw deliveryError;
      }
    },
  };
}

export const defaultEmailService = createEmailService(env);
