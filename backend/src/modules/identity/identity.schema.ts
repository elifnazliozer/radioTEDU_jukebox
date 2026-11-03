import { z } from 'zod';

export const SUPPORTED_REGISTRATION_LANGUAGES = ['en', 'tr', 'ru', 'ar', 'de', 'nl', 'fr', 'it', 'jp'] as const;

// Field set mirrors the legacy registration payload; `age` and the legal flags are
// checked by the service so the policy error messages stay identical.
export const registerRequestSchema = z.strictObject({
  email: z.email().trim().toLowerCase().max(255),
  password: z.string().min(10).max(1024),
  display_name: z.string().trim().min(2).max(100),
  preferred_language: z.enum(SUPPORTED_REGISTRATION_LANGUAGES).optional(),
  age: z.union([z.number().int().min(0).max(120), z.string().regex(/^\d+$/).transform(Number)]).optional(),
  birth_year: z.number().int().min(1900).max(2100).optional(),
  terms_accepted: z.boolean().optional(),
  privacy_acknowledged: z.boolean().optional(),
  terms_version: z.string().max(32).optional(),
  privacy_version: z.string().max(32).optional(),
  newsletter_opt_in: z.boolean().optional(),
  newsletterOptIn: z.boolean().optional(),
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.strictObject({
  email: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(1024),
});

export const guestRequestSchema = z.strictObject({
  display_name: z.string().max(200),
});

export const refreshRequestSchema = z.strictObject({
  refresh_token: z.string().trim().min(1).max(4096).optional(),
});
