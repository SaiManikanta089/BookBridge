import { z } from 'zod';
import { env } from '../config/env.js';
import { isAllowedCollegeEmail, isValidEmailFormat, normalizeEmail } from '../utils/emailParser.js';

export function buildCollegeEmailSchema(allowedDomain = env.allowedEmailDomain) {
  return z
    .string({ required_error: 'College email address is required.' })
    .transform((val) => normalizeEmail(val))
    .refine((val) => val.length > 0, {
      message: 'College email address is required.',
    })
    .refine((val) => isValidEmailFormat(val), {
      message: 'Please enter a valid email address.',
    })
    .refine((val) => isAllowedCollegeEmail(val, allowedDomain), {
      message: `Only official @${allowedDomain} college email addresses are allowed.`,
    });
}

const passwordPolicyRegex =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,72}$/;

export function buildRegisterSchema(config = env) {
  const currentYear = new Date().getFullYear();
  const allowedDepts = config.departmentCodes || [];

  return z
    .object({
      fullName: z
        .string({ required_error: 'Full name is required.' })
        .trim()
        .min(2, 'Full name must be at least 2 characters.')
        .max(150, 'Full name must be at most 150 characters.'),
      email: buildCollegeEmailSchema(config.allowedEmailDomain),
      department: z
        .string({ required_error: 'Department is required.' })
        .trim()
        .min(2, 'Department code must be at least 2 characters.')
        .max(100, 'Department must be at most 100 characters.')
        .transform((val) => val.toUpperCase())
        .refine(
          (val) =>
            allowedDepts.length === 0 || allowedDepts.includes(val),
          {
            message: `Department must be one of the configured department codes: ${allowedDepts.join(', ')}.`,
          }
        ),
      admissionYear: z.coerce
        .number({ invalid_type_error: 'Admission year must be a valid 4-digit year.' })
        .int('Admission year must be a whole number.')
        .min(2000, 'Admission year must be 2000 or later.')
        .max(
          currentYear + 1,
          `Admission year cannot be later than ${currentYear + 1}.`
        ),
      password: z
        .string({ required_error: 'Password is required.' })
        .min(8, 'Password must be at least 8 characters long.')
        .max(72, 'Password must be at most 72 characters long.')
        .regex(
          passwordPolicyRegex,
          'Password must include uppercase, lowercase, a number, and a special character.'
        ),
      confirmPassword: z.string({
        required_error: 'Please confirm your password.',
      }),
    })
    .refine((data) => data.password === data.confirmPassword, {
      message: 'Passwords do not match.',
      path: ['confirmPassword'],
    });
}

export function buildEmailOnlySchema(config = env) {
  return z.object({
    email: buildCollegeEmailSchema(config.allowedEmailDomain),
  });
}

export function buildVerifyOtpSchema(config = env) {
  return z.object({
    email: buildCollegeEmailSchema(config.allowedEmailDomain),
    otp: z
      .string({ required_error: 'Verification code is required.' })
      .trim()
      .regex(/^\d{6}$/, 'Verification code must be exactly 6 digits.'),
  });
}

export function buildLoginSchema() {
  return z.object({
    email: z
      .string({ required_error: 'Email address is required.' })
      .transform((val) => normalizeEmail(val))
      .refine((val) => val.length > 0, {
        message: 'Email address is required.',
      })
      .refine((val) => isValidEmailFormat(val), {
        message: 'Please enter a valid email address.',
      }),
    password: z
      .string({ required_error: 'Password is required.' })
      .min(1, 'Password is required.')
      .max(72, 'Invalid email or password.'),
  });
}

export function formatZodErrors(zodError) {
  const fieldErrors = {};
  for (const issue of zodError.issues) {
    const key = issue.path[0] ? String(issue.path[0]) : 'form';
    if (!fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }
  const firstMessage =
    zodError.issues[0]?.message || 'Please check the submitted information.';
  return { message: firstMessage, fieldErrors };
}
