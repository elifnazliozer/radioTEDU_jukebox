-- Upgrades a database created by the legacy backend (raw-SQL schema) so the Prisma
-- backend can run on it. Additive and idempotent: it only adds what is missing and
-- never drops existing objects; the one data change marks stored Spotify access tokens
-- expired (see the end of the file). Take a backup before running it.
--
-- Fresh databases do not need this file: `npm run migrate` applies prisma/migrations.

BEGIN;

-- Content-addressed upload deduplication (prisma/migrations/20260926000000_song_file_hash).
ALTER TABLE songs ADD COLUMN IF NOT EXISTS file_hash CHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS idx_songs_file_hash_unique ON songs (file_hash);

-- Admin-bound Spotify OAuth state (prisma/migrations/20260926001000_spotify_oauth_admin_binding).
ALTER TABLE spotify_oauth_states ADD COLUMN IF NOT EXISTS admin_user_id UUID;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'spotify_oauth_states_admin_user_id_fkey') THEN
    ALTER TABLE spotify_oauth_states
      ADD CONSTRAINT spotify_oauth_states_admin_user_id_fkey
      FOREIGN KEY (admin_user_id) REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Columns the legacy schema already has on most installs; added here for older ones.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_ip INET;
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(10);
ALTER TABLE queue_items ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ(6);

-- Member library (/api/v1/profile/library, favorites, progress, history).
CREATE TABLE IF NOT EXISTS user_favorites (
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
    kind VARCHAR(30) NOT NULL,
    content_id VARCHAR(255) NOT NULL,
    title VARCHAR(500),
    subtitle VARCHAR(500),
    artwork_url VARCHAR(500),
    created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT user_favorites_pkey PRIMARY KEY (user_id, kind, content_id)
);
CREATE INDEX IF NOT EXISTS idx_user_favorites_user_created ON user_favorites (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS listening_progress (
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
    episode_id VARCHAR(255) NOT NULL,
    position_seconds INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    completed BOOLEAN NOT NULL DEFAULT false,
    title VARCHAR(500),
    subtitle VARCHAR(500),
    artwork_url VARCHAR(500),
    updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT listening_progress_pkey PRIMARY KEY (user_id, episode_id)
);
CREATE INDEX IF NOT EXISTS idx_listening_progress_user_updated ON listening_progress (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS listening_history (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
    kind VARCHAR(30) NOT NULL,
    content_id VARCHAR(255) NOT NULL,
    title VARCHAR(500),
    subtitle VARCHAR(500),
    artwork_url VARCHAR(500),
    event_type VARCHAR(20) NOT NULL DEFAULT 'play',
    position_seconds INTEGER,
    duration_seconds INTEGER,
    listened_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT listening_history_pkey PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS idx_listening_history_user_listened ON listening_history (user_id, listened_at DESC);

-- Older installs created spotify_oauth_states before return_origin existed; Prisma reads it on
-- every OAuth start.
ALTER TABLE spotify_oauth_states ADD COLUMN IF NOT EXISTS return_origin VARCHAR(2048);

-- The legacy backend wrote these timestamp-without-time-zone columns in server local time, while
-- Prisma reads them as UTC, so a legacy token can look valid for hours after it expired. Mark the
-- stored access tokens expired so each is refreshed (with its unchanged refresh token) on first
-- use. Safe to run again: it only costs one extra refresh.
UPDATE spotify_device_auth SET token_expires_at = TIMESTAMP '1970-01-01 00:00:00';
UPDATE spotify_auth SET token_expires_at = TIMESTAMP '1970-01-01 00:00:00';

COMMIT;
