const DEFAULT_ALLOWED_DOMAIN = 'anits.edu.in';
const EMAIL_FORMAT_REGEX =
  /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const ANITS_SUFFIX_REGEX = /^([a-z0-9][a-z0-9._+-]*)\.(\d{2})\.([a-z0-9]{2,10})$/i;

export function normalizeEmail(raw) {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export function isValidEmailFormat(raw) {
  const email = normalizeEmail(raw);
  if (!email || email.length > 255 || email.includes('..')) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  return EMAIL_FORMAT_REGEX.test(email);
}

export function isAllowedCollegeEmail(raw, allowedDomain = DEFAULT_ALLOWED_DOMAIN) {
  const email = normalizeEmail(raw);
  if (!isValidEmailFormat(email)) return false;
  const [, domain] = email.split('@');
  return domain === allowedDomain.toLowerCase();
}

export function parseAnitsEmailMetadata(raw, allowedDomain = DEFAULT_ALLOWED_DOMAIN) {
  const email = normalizeEmail(raw);
  if (!isAllowedCollegeEmail(email, allowedDomain)) {
    return { admissionYear: null, department: null, detected: false };
  }

  const [localPart] = email.split('@');
  const match = localPart.match(ANITS_SUFFIX_REGEX);
  if (!match) {
    return { admissionYear: null, department: null, detected: false };
  }

  const fullYear = 2000 + Number.parseInt(match[2], 10);
  const maxYear = new Date().getFullYear() + 1;
  const department = match[3].toUpperCase();

  if (fullYear < 2000 || fullYear > maxYear) {
    return { admissionYear: null, department, detected: false };
  }
  if (/^\d+$/.test(department)) {
    return { admissionYear: fullYear, department: null, detected: false };
  }

  return { admissionYear: fullYear, department, detected: true };
}

export function evaluatePasswordRules(password = '') {
  return [
    { id: 'length', label: 'At least 8 characters', met: password.length >= 8 },
    { id: 'upper', label: 'One uppercase letter', met: /[A-Z]/.test(password) },
    { id: 'lower', label: 'One lowercase letter', met: /[a-z]/.test(password) },
    { id: 'number', label: 'One number', met: /\d/.test(password) },
    { id: 'special', label: 'One special character', met: /[^A-Za-z0-9]/.test(password) },
  ];
}
