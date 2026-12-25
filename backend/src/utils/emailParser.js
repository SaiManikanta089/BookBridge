import { env } from '../config/env.js';
import { resolveAnitsDepartment } from '../config/anitsDepartments.js';

// Strict single-@ email format check (no whitespace, no angle brackets, exact domain).
const EMAIL_FORMAT_REGEX =
  /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

// Official ANITS student email structure: `<name>.<yy>.<dept>@anits.edu.in`
// Example: `koradasaimanikanta.25.csm@anits.edu.in` -> name: koradasaimanikanta, year: 2025, dept: CSM
const ANITS_STUDENT_EMAIL_REGEX =
  /^([a-z0-9][a-z0-9._'-]*)\.(\d{2})\.([a-z]{2,10})$/i;

export const STUDENT_NAME_ERROR = 'Please enter a valid student name.';

const ALLOWED_NAME_CHARS_REGEX = /^[\p{L}\p{M} .'’\-]+$/u;
const HAS_LETTER_REGEX = /\p{L}/u;
const VALID_NAME_BOUNDARIES_REGEX = /^\p{L}[\p{L}\p{M} .'’\-]*[\p{L}.]$/u;
const REPEATED_PUNCTUATION_REGEX = /[.'’\-]{2,}/u;

export function normalizeStudentName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim();
}

export function isValidStudentName(raw) {
  const name = normalizeStudentName(raw);
  if (name.length < 2 || name.length > 150) return false;
  if (!HAS_LETTER_REGEX.test(name)) return false;
  if (!ALLOWED_NAME_CHARS_REGEX.test(name)) return false;
  if (!VALID_NAME_BOUNDARIES_REGEX.test(name)) return false;
  if (REPEATED_PUNCTUATION_REGEX.test(name)) return false;
  return true;
}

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

export function extractNameFromAnitsEmail(raw, allowedDomain = env.allowedEmailDomain) {
  const parsed = parseAnitsStudentEmail(raw, allowedDomain);
  return parsed.valid ? parsed.studentName : null;
}

export function isValidEmailNamePart(raw, allowedDomain = env.allowedEmailDomain) {
  const email = normalizeEmail(raw);
  if (!isAllowedCollegeEmail(email, allowedDomain)) return false;
  const [localPart] = email.split('@');
  const match = localPart.match(ANITS_STUDENT_EMAIL_REGEX);
  if (!match) return HAS_LETTER_REGEX.test(localPart);
  return HAS_LETTER_REGEX.test(match[1]);
}

/**
 * Strictly parse an ANITS student email address into { valid, studentName, admissionYear, department, departmentName, error }.
 * Example: `koradasaimanikanta.25.csm@anits.edu.in`
 *   -> { valid: true, studentName: 'koradasaimanikanta', admissionYear: 2025, department: 'CSM', departmentName: '...' }
 * NOTE: Parsed details are provisional only; manual admin ID verification remains authoritative.
 */
export function parseAnitsStudentEmail(
  raw,
  allowedDomain = env.allowedEmailDomain,
  extraDepartmentCodes = env.departmentCodes || []
) {
  const email = normalizeEmail(raw);
  if (!email) {
    return { valid: false, error: 'College email address is required.' };
  }
  if (!isValidEmailFormat(email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (!isAllowedCollegeEmail(email, allowedDomain)) {
    return {
      valid: false,
      error: `Only official @${allowedDomain} college email addresses are allowed.`,
    };
  }

  const [localPart] = email.split('@');
  const match = localPart.match(ANITS_STUDENT_EMAIL_REGEX);
  if (!match) {
    return {
      valid: false,
      error: `Use your official ANITS student email format: name.yy.dept@${allowedDomain} (e.g. koradasaimanikanta.25.csm@${allowedDomain}).`,
    };
  }

  const rawNamePart = match[1];
  if (!HAS_LETTER_REGEX.test(rawNamePart) || rawNamePart.length < 2) {
    return { valid: false, error: STUDENT_NAME_ERROR };
  }

  const twoDigitYear = Number.parseInt(match[2], 10);
  const fullYear = 2000 + twoDigitYear;
  const maxYear = new Date().getFullYear() + 1;
  if (fullYear < 2001 || fullYear > maxYear) {
    return {
      valid: false,
      error: `Unrecognized admission year in email (${match[2]}). Expected 01–${String(maxYear % 100).padStart(2, '0')}.`,
    };
  }

  const deptInfo = resolveAnitsDepartment(match[3], extraDepartmentCodes);
  if (!deptInfo) {
    return {
      valid: false,
      error: `Unrecognized ANITS department code "${match[3].toUpperCase()}" in email address.`,
    };
  }

  return {
    valid: true,
    email,
    studentName: rawNamePart,
    admissionYear: fullYear,
    department: deptInfo.code,
    departmentName: deptInfo.name,
  };
}

/**
 * Backwards-compatible metadata helper returning { admissionYear, department, departmentName, studentName, detected }.
 */
export function parseAnitsEmailMetadata(
  raw,
  allowedDomain = env.allowedEmailDomain,
  extraDepartmentCodes = env.departmentCodes || []
) {
  const parsed = parseAnitsStudentEmail(raw, allowedDomain, extraDepartmentCodes);
  if (!parsed.valid) {
    return {
      studentName: null,
      admissionYear: null,
      department: null,
      departmentName: null,
      detected: false,
      error: parsed.error,
    };
  }

  return {
    studentName: parsed.studentName,
    admissionYear: parsed.admissionYear,
    department: parsed.department,
    departmentName: parsed.departmentName,
    detected: true,
    error: null,
  };
}
