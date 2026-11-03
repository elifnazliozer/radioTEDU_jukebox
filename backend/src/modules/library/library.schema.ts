import { z } from 'zod';

// Copied from the legacy `routes/memberLibrary.ts`. These bodies were non-strict there
// (unknown keys are stripped, not rejected), so they stay plain objects for client compatibility.
const MAX_SECONDS = 60 * 60 * 24 * 30;

export const contentKindSchema = z.enum(['station', 'podcast_show', 'podcast_episode']);
export const identifierSchema = z.string().trim().min(1).max(255);
const optionalText = z.string().trim().max(500).optional().nullable();

export const favoriteBodySchema = z.object({
  title: optionalText,
  subtitle: optionalText,
  artwork_url: optionalText,
});

export const progressBodySchema = z.object({
  position_seconds: z.coerce.number().min(0).max(MAX_SECONDS),
  duration_seconds: z.coerce.number().min(0).max(MAX_SECONDS),
  completed: z.boolean().optional().default(false),
  title: optionalText,
  subtitle: optionalText,
  artwork_url: optionalText,
});

export const historyBodySchema = z.object({
  kind: contentKindSchema,
  content_id: identifierSchema,
  title: optionalText,
  subtitle: optionalText,
  artwork_url: optionalText,
  event_type: z.enum(['play', 'resume', 'complete']).default('play'),
  // Bounded like progress: larger values overflow the INTEGER columns.
  position_seconds: z.coerce.number().min(0).max(MAX_SECONDS).nullable().optional(),
  duration_seconds: z.coerce.number().min(0).max(MAX_SECONDS).nullable().optional(),
});
