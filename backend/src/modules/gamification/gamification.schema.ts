import { z } from 'zod';
import { strictObject } from '../../core/validation/validation.middleware.js';

// Limits are copied from the legacy `routes/gamification.ts` validators.
export const uuidSchema = z.string().uuid();

export const emptyBodySchema = strictObject({});

export const gameScoreSubmissionSchema = strictObject({
  score: z.number().int().min(0).max(1_000_000),
  session_id: z.string().uuid(),
});

export const listeningHeartbeatSchema = strictObject({
  content_type: z.enum(['radio', 'podcast']).default('radio'),
  content_id: z.string().trim().max(120).optional().nullable(),
  content_title: z.string().trim().max(500).optional().nullable(),
  // Accepted for compatibility with older clients, but never used to award points.
  listened_seconds: z.number().int().min(0).max(86_400).optional(),
});

export const qrClaimSchema = strictObject({
  code: z.string().trim().min(1).max(2048),
});
