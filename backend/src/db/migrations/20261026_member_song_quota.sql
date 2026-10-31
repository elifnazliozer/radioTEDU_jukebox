-- Narrow additive migration for the 6-hour member song quota (5 adds per window).
-- Apply only after taking a backup of the confirmed active target database.

CREATE TABLE IF NOT EXISTS member_song_quota_windows (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    window_started_at TIMESTAMPTZ NOT NULL,
    songs_added INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
