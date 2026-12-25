import { z } from 'zod';

export const BOOK_GENRES = [
  'Fiction',
  'Non-Fiction',
  'Science',
  'Technology',
  'Programming',
  'Mathematics',
  'Engineering',
  'Business',
  'Biography',
  'Self-Help',
  'Other',
];

export const BOOK_CONDITIONS = [
  'New',
  'Like New',
  'Good',
  'Fair',
  'Acceptable',
];

export const SHARING_TYPES = ['FREE', 'RENT'];

const MONETARY_REGEX = /^\d+(?:\.\d{1,2})?$/;

export const bookPayloadSchema = z
  .object({
    title: z
      .string({ required_error: 'Book title is required.' })
      .trim()
      .min(2, 'Book title must be at least 2 characters.')
      .max(200, 'Book title must be at most 200 characters.'),
    genre: z.enum(BOOK_GENRES, {
      errorMap: () => ({ message: 'Please select a valid genre.' }),
    }),
    condition: z.enum(BOOK_CONDITIONS, {
      errorMap: () => ({ message: 'Please select a valid book condition.' }),
    }),
    sharingType: z
      .string({ required_error: 'Please choose Free or Rent.' })
      .trim()
      .toUpperCase()
      .pipe(
        z.enum(SHARING_TYPES, {
          errorMap: () => ({ message: 'Sharing type must be FREE or RENT.' }),
        })
      ),
    rentalPrice: z.union([z.string(), z.number()]).optional(),
    rentalDurationDays: z.union([z.string(), z.number()]).optional(),
    description: z
      .string()
      .trim()
      .max(2000, 'Book description must be at most 2000 characters.')
      .optional()
      .default(''),
    availableQuantity: z
      .union([z.string(), z.number()])
      .optional()
      .transform((val) => {
        if (val === undefined || String(val).trim() === '') return 1;
        return Number(val);
      })
      .refine((val) => Number.isInteger(val) && val >= 1 && val <= 1000, {
        message: 'Available quantity must be a whole number of at least 1.',
      }),
    pickupLocation: z
      .string({ required_error: 'Campus pickup location is required.' })
      .trim()
      .min(2, 'Campus pickup location must be at least 2 characters.')
      .max(200, 'Campus pickup location must be at most 200 characters.'),
  })
  .superRefine((data, ctx) => {
    if (data.sharingType === 'RENT') {
      const rawPrice = String(data.rentalPrice ?? '').trim();
      if (!rawPrice) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rentalPrice'],
          message: 'Rental price is required for paid rentals.',
        });
      } else if (!MONETARY_REGEX.test(rawPrice)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rentalPrice'],
          message: 'Rental price must be a valid amount with up to 2 decimal places.',
        });
      } else {
        const numericPrice = Number(rawPrice);
        if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['rentalPrice'],
            message: 'Rental price must be greater than ₹0.',
          });
        } else if (numericPrice > 999999.99) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['rentalPrice'],
            message: 'Rental price is too large.',
          });
        }
      }

      const rawDuration = String(data.rentalDurationDays ?? '').trim();
      if (!rawDuration) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rentalDurationDays'],
          message: 'Rental duration (days) is required for paid rentals.',
        });
      } else if (!/^\d+$/.test(rawDuration)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rentalDurationDays'],
          message: 'Rental duration must be a positive whole number of days.',
        });
      } else {
        const duration = Number.parseInt(rawDuration, 10);
        if (duration <= 0 || duration > 365) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['rentalDurationDays'],
            message: 'Rental duration must be between 1 and 365 days.',
          });
        }
      }
    }
  });

/**
 * Normalize validated book payload so FREE books always enforce
 * rental_price = "0.00" and rental_duration_days = null server-side.
 */
export function normalizeBookPayload(parsedData) {
  const isFree = parsedData.sharingType === 'FREE';
  const normalizedPrice = isFree
    ? '0.00'
    : Number(parsedData.rentalPrice).toFixed(2);
  const normalizedDuration = isFree
    ? null
    : Number.parseInt(String(parsedData.rentalDurationDays), 10);

  return {
    title: parsedData.title,
    genre: parsedData.genre,
    condition: parsedData.condition,
    sharingType: parsedData.sharingType,
    rentalPrice: normalizedPrice,
    rentalDurationDays: normalizedDuration,
    description: parsedData.description || null,
    availableQuantity: parsedData.availableQuantity,
    pickupLocation: parsedData.pickupLocation,
  };
}
