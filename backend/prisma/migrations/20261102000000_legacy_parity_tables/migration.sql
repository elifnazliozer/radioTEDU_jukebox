◇ injected env (17) from .env // tip: ⌘ override existing { override: true }
-- AlterTable
ALTER TABLE "users" ADD COLUMN     "last_ip" INET,
ADD COLUMN     "preferred_language" VARCHAR(10);

-- AlterTable
ALTER TABLE "queue_items" ADD COLUMN     "started_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "app_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" VARCHAR(180) NOT NULL,
    "description" TEXT,
    "starts_at" TIMESTAMP(6),
    "ends_at" TIMESTAMP(6),
    "location" VARCHAR(255),
    "image_url" TEXT,
    "external_event_id" VARCHAR(120),
    "check_in_points" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB DEFAULT '{}',
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "arcade_games" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" VARCHAR(80) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "point_rate" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "daily_point_limit" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB DEFAULT '{}',
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "arcade_games_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "badges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" VARCHAR(80) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "icon" VARCHAR(120),
    "category" VARCHAR(30) NOT NULL DEFAULT 'general',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "badges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comment_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "comment_id" UUID NOT NULL,
    "reporter_user_id" UUID NOT NULL,
    "reason" VARCHAR(120),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comment_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "target_type" VARCHAR(30) NOT NULL,
    "target_id" VARCHAR(120) NOT NULL,
    "body" TEXT NOT NULL,
    "is_hidden" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_registrations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'registered',
    "ticket_code" VARCHAR(120),
    "checked_in_at" TIMESTAMP(6),
    "metadata" JSONB DEFAULT '{}',
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_registrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_play_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "game_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "started_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(6) NOT NULL,
    "submitted_at" TIMESTAMP(6),

    CONSTRAINT "game_play_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_score_submissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "game_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "score" INTEGER NOT NULL DEFAULT 0,
    "points_awarded" INTEGER NOT NULL DEFAULT 0,
    "submitted_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "client_round_id" VARCHAR(120),
    "play_duration_ms" INTEGER,
    "submission_source" VARCHAR(30),
    "session_id" UUID,

    CONSTRAINT "game_score_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_acceptance_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "event_type" VARCHAR(40) NOT NULL,
    "terms_version" VARCHAR(32) NOT NULL,
    "privacy_version" VARCHAR(32) NOT NULL,
    "age_18_confirmed" BOOLEAN,
    "channel" VARCHAR(30) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_acceptance_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listening_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "content_type" VARCHAR(30) NOT NULL,
    "content_id" VARCHAR(120),
    "content_title" VARCHAR(500),
    "started_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "last_heartbeat_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "listened_seconds" INTEGER NOT NULL DEFAULT 0,
    "points_awarded" INTEGER NOT NULL DEFAULT 0,
    "metadata" JSONB DEFAULT '{}',

    CONSTRAINT "listening_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "item_kind" VARCHAR(30) NOT NULL DEFAULT 'digital',
    "cost_points" INTEGER NOT NULL DEFAULT 0,
    "image_url" TEXT,
    "stock_quantity" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB DEFAULT '{}',
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_redemptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "market_item_id" UUID NOT NULL,
    "cost_points" INTEGER NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'pending',
    "redemption_code" VARCHAR(120),
    "metadata" JSONB DEFAULT '{}',
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_song_quota_windows" (
    "user_id" UUID NOT NULL,
    "window_started_at" TIMESTAMPTZ(6) NOT NULL,
    "songs_added" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_song_quota_windows_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "points_ledger" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "category" VARCHAR(30) NOT NULL,
    "source_type" VARCHAR(50) NOT NULL,
    "source_id" VARCHAR(100),
    "metadata" JSONB DEFAULT '{}',
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "points_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qr_reward_claims" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "qr_reward_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "points_awarded" INTEGER NOT NULL DEFAULT 0,
    "claimed_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qr_reward_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qr_rewards" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(120) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "points" INTEGER NOT NULL DEFAULT 0,
    "event_id" UUID,
    "starts_at" TIMESTAMP(6),
    "ends_at" TIMESTAMP(6),
    "max_claims_per_user" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB DEFAULT '{}',
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qr_rewards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_badges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "badge_id" UUID NOT NULL,
    "awarded_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_badges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_monthly_rank_scores" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "year_month" VARCHAR(7) NOT NULL,
    "score" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_monthly_rank_scores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_points" (
    "user_id" UUID NOT NULL,
    "lifetime_points" INTEGER NOT NULL DEFAULT 0,
    "spendable_points" INTEGER NOT NULL DEFAULT 0,
    "monthly_points" INTEGER NOT NULL DEFAULT 0,
    "listening_points" INTEGER NOT NULL DEFAULT 0,
    "events_points" INTEGER NOT NULL DEFAULT 0,
    "games_points" INTEGER NOT NULL DEFAULT 0,
    "social_points" INTEGER NOT NULL DEFAULT 0,
    "jukebox_points" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_points_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "user_favorites" (
    "user_id" UUID NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "content_id" VARCHAR(255) NOT NULL,
    "title" VARCHAR(500),
    "subtitle" VARCHAR(500),
    "artwork_url" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_favorites_pkey" PRIMARY KEY ("user_id","kind","content_id")
);

-- CreateTable
CREATE TABLE "listening_progress" (
    "user_id" UUID NOT NULL,
    "episode_id" VARCHAR(255) NOT NULL,
    "position_seconds" INTEGER NOT NULL DEFAULT 0,
    "duration_seconds" INTEGER NOT NULL DEFAULT 0,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "title" VARCHAR(500),
    "subtitle" VARCHAR(500),
    "artwork_url" VARCHAR(500),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listening_progress_pkey" PRIMARY KEY ("user_id","episode_id")
);

-- CreateTable
CREATE TABLE "listening_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "content_id" VARCHAR(255) NOT NULL,
    "title" VARCHAR(500),
    "subtitle" VARCHAR(500),
    "artwork_url" VARCHAR(500),
    "event_type" VARCHAR(20) NOT NULL DEFAULT 'play',
    "position_seconds" INTEGER,
    "duration_seconds" INTEGER,
    "listened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listening_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_app_events_active_starts" ON "app_events"("is_active", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "arcade_games_slug_key" ON "arcade_games"("slug");

-- CreateIndex
CREATE INDEX "idx_arcade_games_active" ON "arcade_games"("is_active", "title");

-- CreateIndex
CREATE UNIQUE INDEX "badges_slug_key" ON "badges"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "comment_reports_comment_id_reporter_user_id_key" ON "comment_reports"("comment_id", "reporter_user_id");

-- CreateIndex
CREATE INDEX "idx_comments_target" ON "comments"("target_type", "target_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_event_registrations_event" ON "event_registrations"("event_id", "status");

-- CreateIndex
CREATE INDEX "idx_event_registrations_user" ON "event_registrations"("user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "event_registrations_user_id_event_id_key" ON "event_registrations"("user_id", "event_id");

-- CreateIndex
CREATE INDEX "idx_game_play_sessions_user_game" ON "game_play_sessions"("user_id", "game_id", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "idx_game_score_session_once" ON "game_score_submissions"("session_id");

-- CreateIndex
CREATE INDEX "idx_game_score_submissions_game_score" ON "game_score_submissions"("game_id", "score" DESC);

-- CreateIndex
CREATE INDEX "idx_game_score_submissions_user_day" ON "game_score_submissions"("user_id", "submitted_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "idx_game_score_round_once" ON "game_score_submissions"("game_id", "user_id", "client_round_id");

-- CreateIndex
CREATE UNIQUE INDEX "legal_acceptance_events_user_id_event_type_key" ON "legal_acceptance_events"("user_id", "event_type");

-- CreateIndex
CREATE INDEX "idx_listening_sessions_user_started" ON "listening_sessions"("user_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "idx_market_items_active_cost" ON "market_items"("is_active", "cost_points");

-- CreateIndex
CREATE INDEX "idx_market_redemptions_user" ON "market_redemptions"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_points_ledger_category_created" ON "points_ledger"("category", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_points_ledger_user_created" ON "points_ledger"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_qr_reward_claims_user" ON "qr_reward_claims"("user_id", "claimed_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "qr_reward_claims_qr_reward_id_user_id_key" ON "qr_reward_claims"("qr_reward_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "qr_rewards_code_key" ON "qr_rewards"("code");

-- CreateIndex
CREATE INDEX "idx_user_badges_user" ON "user_badges"("user_id", "awarded_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "user_badges_user_id_badge_id_key" ON "user_badges"("user_id", "badge_id");

-- CreateIndex
CREATE INDEX "idx_user_monthly_rank_scores_user_month" ON "user_monthly_rank_scores"("user_id", "year_month");

-- CreateIndex
CREATE UNIQUE INDEX "user_monthly_rank_scores_user_id_year_month_key" ON "user_monthly_rank_scores"("user_id", "year_month");

-- CreateIndex
CREATE INDEX "idx_user_points_events" ON "user_points"("events_points" DESC);

-- CreateIndex
CREATE INDEX "idx_user_points_games" ON "user_points"("games_points" DESC);

-- CreateIndex
CREATE INDEX "idx_user_points_jukebox" ON "user_points"("jukebox_points" DESC);

-- CreateIndex
CREATE INDEX "idx_user_points_lifetime" ON "user_points"("lifetime_points" DESC);

-- CreateIndex
CREATE INDEX "idx_user_points_listening" ON "user_points"("listening_points" DESC);

-- CreateIndex
CREATE INDEX "idx_user_points_monthly" ON "user_points"("monthly_points" DESC);

-- CreateIndex
CREATE INDEX "idx_user_points_social" ON "user_points"("social_points" DESC);

-- CreateIndex
CREATE INDEX "idx_user_points_spendable" ON "user_points"("spendable_points" DESC);

-- CreateIndex
CREATE INDEX "idx_user_favorites_user_created" ON "user_favorites"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_listening_progress_user_updated" ON "listening_progress"("user_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "idx_listening_history_user_listened" ON "listening_history"("user_id", "listened_at" DESC);

-- AddForeignKey
ALTER TABLE "comment_reports" ADD CONSTRAINT "comment_reports_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "comments"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "comment_reports" ADD CONSTRAINT "comment_reports_reporter_user_id_fkey" FOREIGN KEY ("reporter_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_registrations" ADD CONSTRAINT "event_registrations_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "app_events"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_registrations" ADD CONSTRAINT "event_registrations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "game_play_sessions" ADD CONSTRAINT "game_play_sessions_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "arcade_games"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "game_play_sessions" ADD CONSTRAINT "game_play_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "game_score_submissions" ADD CONSTRAINT "game_score_submissions_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "arcade_games"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "game_score_submissions" ADD CONSTRAINT "game_score_submissions_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_play_sessions"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "game_score_submissions" ADD CONSTRAINT "game_score_submissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "legal_acceptance_events" ADD CONSTRAINT "legal_acceptance_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "listening_sessions" ADD CONSTRAINT "listening_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "market_redemptions" ADD CONSTRAINT "market_redemptions_market_item_id_fkey" FOREIGN KEY ("market_item_id") REFERENCES "market_items"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "market_redemptions" ADD CONSTRAINT "market_redemptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "member_song_quota_windows" ADD CONSTRAINT "member_song_quota_windows_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "points_ledger" ADD CONSTRAINT "points_ledger_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "qr_reward_claims" ADD CONSTRAINT "qr_reward_claims_qr_reward_id_fkey" FOREIGN KEY ("qr_reward_id") REFERENCES "qr_rewards"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "qr_reward_claims" ADD CONSTRAINT "qr_reward_claims_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "qr_rewards" ADD CONSTRAINT "qr_rewards_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "app_events"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "user_badges" ADD CONSTRAINT "user_badges_badge_id_fkey" FOREIGN KEY ("badge_id") REFERENCES "badges"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "user_badges" ADD CONSTRAINT "user_badges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "user_monthly_rank_scores" ADD CONSTRAINT "user_monthly_rank_scores_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "user_points" ADD CONSTRAINT "user_points_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listening_progress" ADD CONSTRAINT "listening_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listening_history" ADD CONSTRAINT "listening_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

