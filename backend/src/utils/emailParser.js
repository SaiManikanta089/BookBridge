import { env } from '../config/env.js';

// Strict single-@ email format check (no whitespace, no angle brackets, exact domain).
const EMAIL_FORMAT_REGEX =
  /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

// Common ANITS suffix pattern, e.g. `koradasaimanikanta.25.csm@anits.edu.in`
// Does NOT reject emails that don't match this local-part pattern.
const ANITS_SUFFIX_REGEX = /^([a-z0-9][a-z0-9._+-]*)\.(\d{2})\.([a-z0-9]{2,10})$/i;

export function normalizeEmail(raw) {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export function isValidEmailFormat(raw) {
  const email = normalizeEmail(raw);
  if (!email || email.length > 255) return false;
  if (email.includes('..')) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  return EMAIL_FORMAT_REGEX.test(email);
}

export function isAllowedCollegeEmail(raw, allowedDomain = env.allowedEmailDomain) {
  const email = normalizeEmail(raw);
  if (!isValidEmailFormat(email)) return false;
  const [, domain] = email.split('@');
  return domain === allowedDomain.toLowerCase();
}

export function parseAnitsEmailMetadata(raw, allowedDomain = env.allowedEmailDomain) {
  const email = normalizeEmail(raw);
  if (!isAllowedCollegeEmail(email, allowedDomain)) {
    return { admissionYear: null, department: null, detected: false };
  }

  const [localPart] = email.split('@');
  const match = localPart.match(ANITS_SUFFIX_REGEX);
  if (!match) {
    return { admissionYear: null, department: null, detected: false };
  }

  const twoDigitYear = Number.parseInt(match[2], 10);
  const fullYear = 2000 + twoDigitYear;
  const maxYear = new Date().getFullYear() + 1;
  const department = match[3].toUpperCase();

  // Only accept plausible admission years (ANITS opened in 2001)
  if (fullYear < 2000 || fullYear > maxYear) {
    return { admissionYear: null, department, detected: false };
  }

  // Ensure department suffix isn't purely numeric
  if (/^\d+$/.test(department)) {
    return { admissionYear: fullYear, department: null, detected: false };
  }

  return {
    admissionYear: fullYear,
    department,
    detected: true,
  };
}
