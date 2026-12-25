import { z } from 'zod';
import { env } from '../config/env.js';
import {
  STUDENT_NAME_ERROR,
  isAllowedCollegeEmail,
  isValidEmailFormat,
  isValidStudentName,
  normalizeEmail,
  normalizeStudentName,
  parseAnitsStudentEmail,
} from '../utils/emailParser.js';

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
        .string({ required_error: STUDENT_NAME_ERROR })
        .transform((val) => normalizeStudentName(val))
        .refine((val) => isValidStudentName(val), {
          message: STUDENT_NAME_ERROR,
        }),
      email: buildCollegeEmailSchema(config.allowedEmailDomain).superRefine(
        (val, ctx) => {
          const parsed = parseAnitsStudentEmail(
            val,
            config.allowedEmailDomain,
            allowedDepts
          );
          if (!parsed.valid) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: parsed.error,
            });
          }
        }
      ),
      department: z
        .string()
        .trim()
        .max(100, 'Department must be at most 100 characters.')
        .optional()
        .transform((val) => (val ? val.toUpperCase() : '')),
      admissionYear: z.coerce
        .number({ invalid_type_error: 'Admission year must be a valid 4-digit year.' })
        .int('Admission year must be a whole number.')
        .min(2001, 'Admission year must be 2001 or later.')
        .max(
          currentYear + 1,
          `Admission year cannot be later than ${currentYear + 1}.`
        )
        .optional(),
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
    })
    .transform((data) => {
      // Authoritatively derive department & admission year from validated ANITS email suffix
      // so clients cannot tamper with extracted values in the request body.
      const parsed = parseAnitsStudentEmail(
        data.email,
        config.allowedEmailDomain,
        allowedDepts
      );
      return {
        ...data,
        department: parsed.valid ? parsed.department : data.department,
        admissionYear: parsed.valid ? parsed.admissionYear : data.admissionYear,
      };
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
