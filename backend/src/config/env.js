import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return ['true', '1', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function parsePositiveInt(value, fallback) {
  const num = Number.parseInt(value, 10);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function parseDepartmentCodes(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const seen = new Set();
  return raw
    .split(',')
    .map((item) => item.trim().toUpperCase())
    .filter((item) => {
      if (!item || seen.has(item)) return false;
      seen.add(item);
      return true;
    });
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';

export const env = {
  nodeEnv,
  isProduction,
  port: parsePositiveInt(process.env.PORT, 5000),
  frontendOrigin: process.env.FRONTEND_ORIGIN || 'http://localhost:5173',

  databaseUrl: (process.env.DATABASE_URL || '').trim(),
  dbSsl: parseBoolean(process.env.DB_SSL, false),
  dbSslSetExplicitly: process.env.DB_SSL !== undefined && process.env.DB_SSL !== '',
  dbSslRejectUnauthorized: parseBoolean(
    process.env.DB_SSL_REJECT_UNAUTHORIZED,
    true
  ),
  dbSslCaPath: (process.env.DB_SSL_CA_PATH || '').trim(),

  jwtSecret: (process.env.JWT_SECRET || '').trim(),
  jwtExpiresIn: (process.env.JWT_EXPIRES_IN || '7d').trim(),
  otpSecret: (process.env.OTP_SECRET || '').trim(),

  cookieName: (process.env.COOKIE_NAME || 'bookbridge_session').trim(),
  cookieDomain: (process.env.COOKIE_DOMAIN || '').trim() || undefined,
  cookieSecure: isProduction
    ? true
    : parseBoolean(process.env.COOKIE_SECURE, false),
  cookieSameSite: (process.env.COOKIE_SAME_SITE || 'lax').trim().toLowerCase(),

  otpExpiryMinutes: parsePositiveInt(process.env.OTP_EXPIRY_MINUTES, 5),
  otpResendCooldownSeconds: parsePositiveInt(
    process.env.OTP_RESEND_COOLDOWN_SECONDS,
    60
  ),
  otpMaxAttempts: parsePositiveInt(process.env.OTP_MAX_ATTEMPTS, 5),

  allowedEmailDomain: (process.env.ALLOWED_EMAIL_DOMAIN || 'anits.edu.in')
    .trim()
    .toLowerCase(),
  collegeName: (
    process.env.COLLEGE_NAME ||
    'Anil Neerukonda Institute of Technology and Sciences (ANITS)'
  ).trim(),
  departmentCodes: parseDepartmentCodes(process.env.DEPARTMENT_CODES),

  emailProvider: (process.env.EMAIL_PROVIDER || '').trim().toLowerCase(),

  brevo: {
    apiKey: (process.env.BREVO_API_KEY || '').trim(),
    senderEmail: (
      process.env.BREVO_SENDER_EMAIL ||
      process.env.SMTP_FROM_EMAIL ||
      process.env.SMTP_USER ||
      ''
    ).trim(),
    senderName: (
      process.env.BREVO_SENDER_NAME ||
      process.env.SMTP_FROM_NAME ||
      'BookBridge ANITS'
    ).trim(),
  },

  smtp: {
    host: (process.env.SMTP_HOST || '').trim(),
    port: parsePositiveInt(process.env.SMTP_PORT, 587),
    secure: parseBoolean(process.env.SMTP_SECURE, false),
    user: (process.env.SMTP_USER || '').trim(),
    // Gmail App Passwords are often pasted in 4-char space-separated groups; normalize safely
    pass:
      (process.env.SMTP_HOST || '').trim().toLowerCase() === 'smtp.gmail.com'
        ? (process.env.SMTP_PASS || '').replace(/\s+/g, '')
        : process.env.SMTP_PASS || '',
    fromName: (process.env.SMTP_FROM_NAME || 'BookBridge ANITS').trim(),
    fromEmail: (process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER || '').trim(),
  },

  storage: {
    driver: (process.env.STORAGE_DRIVER || '').trim().toLowerCase(),
    localDir: (
      process.env.LOCAL_STORAGE_DIR ||
      path.resolve(__dirname, '../../private-storage')
    ).trim(),
    maxUploadBytes: parsePositiveInt(
      process.env.MAX_UPLOAD_BYTES,
      5 * 1024 * 1024
    ),
    retentionDays: parsePositiveInt(process.env.DOCUMENT_RETENTION_DAYS, 365),
    supabaseUrl: (process.env.SUPABASE_URL || '').trim(),
    supabaseServiceRoleKey: (
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SECRET_KEY ||
      ''
    ).trim(),
    supabaseBucket: (
      process.env.SUPABASE_STORAGE_BUCKET || 'student-verifications'
    ).trim(),
    cloudBucket: (process.env.STORAGE_BUCKET || '').trim(),
    cloudRegion: (process.env.STORAGE_REGION || '').trim(),
    cloudEndpoint: (process.env.STORAGE_ENDPOINT || '').trim(),
  },
};

export function resolveEmailProvider(config = env) {
  const explicit = (config.emailProvider || '').trim().toLowerCase();
  if (explicit === 'brevo' || explicit === 'smtp') {
    return explicit;
  }
  if (explicit) {
    return explicit;
  }
  // Always prefer Brevo HTTPS API over raw SMTP in production
  if (config.isProduction) {
    return 'brevo';
  }
  if (config.brevo?.apiKey) {
    return 'brevo';
  }
  return 'smtp';
}

export function isBrevoConfigured(brevoConfig = env.brevo) {
  return Boolean(brevoConfig?.apiKey && brevoConfig?.senderEmail);
}

export function isSmtpConfigured(smtpConfig = env.smtp) {
  return Boolean(
    smtpConfig.host &&
      smtpConfig.port &&
      smtpConfig.user &&
      smtpConfig.pass &&
      smtpConfig.fromEmail
  );
}

export function getMissingConfigWarnings(config = env) {
  const warnings = [];
  if (!config.databaseUrl) warnings.push('DATABASE_URL');
  if (!config.jwtSecret) warnings.push('JWT_SECRET');
  if (!config.otpSecret) warnings.push('OTP_SECRET');

  const provider = resolveEmailProvider(config);
  if (provider === 'brevo') {
    if (!config.brevo?.apiKey) warnings.push('BREVO_API_KEY');
    if (!config.brevo?.senderEmail) warnings.push('BREVO_SENDER_EMAIL');
  } else {
    if (!config.smtp.host) warnings.push('SMTP_HOST');
    if (!config.smtp.user) warnings.push('SMTP_USER');
    if (!config.smtp.pass) warnings.push('SMTP_PASS');
    if (!config.smtp.fromEmail) warnings.push('SMTP_FROM_EMAIL');
  }

  if (config.storage.driver === 'supabase') {
    if (!config.storage.supabaseUrl) warnings.push('SUPABASE_URL');
    if (!config.storage.supabaseServiceRoleKey) warnings.push('SUPABASE_SERVICE_ROLE_KEY');
    if (!config.storage.supabaseBucket) warnings.push('SUPABASE_STORAGE_BUCKET');
  }
  return warnings;
}

export function requireSecret(name, value) {
  if (!value || value.length < 16 || value.startsWith('REPLACE_WITH_')) {
    const err = new Error(
      `Server secret ${name} is missing or not configured securely.`
    );
    err.code = 'MISSING_SECRET';
    err.statusCode = 500;
    throw err;
  }
  return value;
}
