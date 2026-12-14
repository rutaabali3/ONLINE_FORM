import { z } from 'zod';

export const SHIRT_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'] as const;
export type ShirtSize = (typeof SHIRT_SIZES)[number];

export const MIN_SHIRT_NUMBER = 0;
export const MAX_SHIRT_NUMBER = 99;

// Reject/strip ASCII control chars (C0/DEL/C1), zero-width chars, and bidi overrides.
const DISALLOWED_NAME_CHARS_RE =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;
const DISALLOWED_NAME_CHARS_GLOBAL_RE = new RegExp(DISALLOWED_NAME_CHARS_RE.source, 'g');

export function normalizeName(raw: string): string {
  return raw
    .replace(DISALLOWED_NAME_CHARS_GLOBAL_RE, '')
    .trim()
    .replace(/\s+/g, ' ');
}

const nameSchema = z
  .string({ error: 'Name on shirt is required.' })
  .max(120, { error: 'Name on shirt is too long.' })
  .refine((val) => !DISALLOWED_NAME_CHARS_RE.test(val), {
    error: 'Name on shirt contains unsupported control or invisible characters.',
  })
  .transform(normalizeName)
  .pipe(
    z
      .string()
      .min(2, { error: 'Name on shirt must be at least 2 characters.' })
      .max(40, { error: 'Name on shirt must be 40 characters or fewer.' })
      .refine((val) => val.replace(/\s+/g, '').length >= 2, {
        error: 'Name on shirt must contain at least 2 non-space characters.',
      })
  );

const shirtNumberSchema = z.preprocess(
  (val) => {
    if (typeof val === 'number') return val;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (/^\d+$/.test(trimmed)) {
        return Number(trimmed);
      }
    }
    return NaN;
  },
  z
    .number({ error: 'Shirt number must be a whole number.' })
    .int({ error: 'Shirt number must be a whole number.' })
    .min(MIN_SHIRT_NUMBER, {
      error: `Shirt number must be between ${MIN_SHIRT_NUMBER} and ${MAX_SHIRT_NUMBER}.`,
    })
    .max(MAX_SHIRT_NUMBER, {
      error: `Shirt number must be between ${MIN_SHIRT_NUMBER} and ${MAX_SHIRT_NUMBER}.`,
    })
);

const shirtSizeSchema = z.enum(SHIRT_SIZES, {
  error: 'Please pick a valid shirt size (XS–3XL).',
});

export const shirtOrderInputSchema = z
  .object({
    name: nameSchema,
    shirtNumber: shirtNumberSchema,
    size: shirtSizeSchema,
  })
  .strict();

export type ShirtOrderInput = z.infer<typeof shirtOrderInputSchema>;

export const adminOrderInputSchema = shirtOrderInputSchema
  .extend({
    paid: z.boolean().optional().default(false),
  })
  .strict();

export const adminPaymentPatchSchema = z
  .object({
    paid: z.boolean(),
  })
  .strict();

export const adminOrderUpdateSchema = shirtOrderInputSchema
  .extend({
    paid: z.boolean().optional(),
  })
  .strict();

export const adminPatchOrderSchema = z.union([
  adminPaymentPatchSchema,
  adminOrderUpdateSchema,
]);

export const adminSettingsSchema = z
  .object({
    submissionsOpen: z.boolean(),
  })
  .strict();

export const adminLoginSchema = z
  .object({
    slug: z
      .string({ error: 'Invalid credentials.' })
      .min(1, { error: 'Invalid credentials.' })
      .max(128, { error: 'Invalid credentials.' }),
    password: z
      .string({ error: 'Invalid credentials.' })
      .min(1, { error: 'Invalid credentials.' })
      .max(256, { error: 'Invalid credentials.' }),
  })
  .strict();

export function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; cause?: unknown };
  if (record.code === '23505') return true;
  if (record.cause && typeof record.cause === 'object') {
    return (record.cause as { code?: unknown }).code === '23505';
  }
  return false;
}
