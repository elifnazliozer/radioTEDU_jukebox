import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const databaseUrlSchema = z.string().url();

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  HEALTHCHECK_TOKEN: z.string().min(32).optional(),
  JWT_ISSUER: z.string().min(1).default('radiotedu-api'),
  JWT_AUDIENCE: z.string().min(1).default('radiotedu-client'),
  JWT_ALLOW_LEGACY_TOKENS: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  RADIO_STREAM_URL: z.string().url().optional(),
  UPLOAD_DIRECTORY: z.string().trim().min(1).default('./uploads'),
  KIOSK_STATIC_DIRECTORY: z.string().trim().min(1).default('../kiosk-web'),
  CONTROLLER_DIST_DIRECTORY: z.string().trim().min(1).default('../jukebox-web-controller/dist'),
  FFPROBE_PATH: z.string().trim().min(1).default('ffprobe'),
  SPOTIFY_CLIENT_ID: z.string().trim().optional(),
  SPOTIFY_CLIENT_SECRET: z.string().trim().optional(),
  SPOTIFY_REDIRECT_URI: z.string().url().optional(),
  SPOTIFY_ENCRYPTION_KEY: z.string().min(32).optional(),
  // Optional Laya (laya-serve) lyrics classifier. Unset LAYA_URL keeps the keyword-only lyrics filter.
  LAYA_URL: z.string().url().optional(),
  LAYA_API_KEY: z.string().trim().optional(),
  LAYA_MODEL: z.string().trim().min(1).default('multilingual'),
  LAYA_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  // A lyric chunk counts as profane at this model probability or higher.
  LAYA_CHUNK_THRESHOLD: z.coerce.number().min(0).max(1).default(0.5),
  // A song is blocked when the share of profane chunks is strictly above this (0.5 = "50% + 1").
  LAYA_BLOCK_RATIO: z.coerce.number().min(0).max(1).default(0.5),
  // Reverse proxies in front of the app (IIS). Express then takes the client IP from the last
  // X-Forwarded-For hops instead of the proxy address, so per-IP rate limits work. Legacy used 1.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  // Unset means the app is served at the root, as in the legacy backend; production sets /jukebox.
  PUBLIC_BASE_PATH: z.string().default('').transform((value) => {
    const normalized = value.trim();
    if (!normalized || normalized === '/') return '';
    return `/${normalized.replace(/^\/+|\/+$/g, '')}`;
  }),
  QR_REWARD_SIGNING_SECRET: z.string().min(32).optional(),
  RADIO_HISTORY_SOURCES: z.string().trim().optional(),
  PODCAST_SYNC_INTERVAL_HOURS: z.coerce.number().positive().default(6),
  DEFAULT_PODCAST_FEEDS: z.string().trim().optional(),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean)),
}).superRefine((environment, context) => {
  // Every Spotify token refresh is stored encrypted, so without the key kiosk playback stops as
  // soon as the first token expires. Fail at startup instead of an hour into production.
  if (environment.NODE_ENV === 'production' && !environment.SPOTIFY_ENCRYPTION_KEY) {
    context.addIssue({
      code: 'custom',
      path: ['SPOTIFY_ENCRYPTION_KEY'],
      message: 'SPOTIFY_ENCRYPTION_KEY is required in production (at least 32 characters)',
    });
  }
});

export type Environment = z.infer<typeof environmentSchema>;

export function loadEnvironment(): Environment {
  // An empty `KEY=` line in .env means "not set" (legacy behaviour), not an invalid value.
  const configured = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ''));
  return environmentSchema.parse(configured);
}

export function getDatabaseUrl(): string {
  return databaseUrlSchema.parse(process.env.DATABASE_URL);
}
