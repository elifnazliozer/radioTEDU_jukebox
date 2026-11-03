import type { LedgerCategory } from '../gamification-rules.js';

// Row shapes mirror the legacy SQL projections so the JSON stays byte-compatible for existing clients.
export interface UserPointsRow {
  lifetime_points: number;
  spendable_points: number;
  monthly_points: number;
  listening_points: number;
  events_points: number;
  games_points: number;
  social_points: number;
  jukebox_points: number;
}

export interface GamificationProfileRow {
  user: { id: string; display_name: string; avatar_url: string | null; is_guest: boolean | null };
  points: UserPointsRow | null;
}

export interface EventSummaryRow {
  id: string; title: string; description: string | null; starts_at: Date | null; ends_at: Date | null;
  location: string | null; image_url: string | null; check_in_points: number;
}
export type EventRow = EventSummaryRow & { metadata: unknown };

export interface GameRow {
  id: string; slug: string; title: string; description: string | null;
  point_rate: string; daily_point_limit: number; metadata: unknown;
}

export interface MarketItemSummaryRow {
  id: string; title: string; description: string | null; item_kind: string; cost_points: number;
  image_url: string | null; stock_quantity: number | null;
}
export type MarketItemRow = MarketItemSummaryRow & { metadata: unknown };

export interface MarketRedemptionRow {
  id: string; user_id: string; market_item_id: string; cost_points: number; status: string;
  redemption_code: string | null; metadata: unknown; created_at: Date | null;
}

export interface EventRegistrationRow {
  id: string; user_id: string; event_id: string; status: string; ticket_code: string | null;
  checked_in_at: Date | null; metadata: unknown; created_at: Date | null;
}

export interface TicketRow {
  id: string; status: string; ticket_code: string | null; checked_in_at: Date | null; created_at: Date | null;
  event_id: string; title: string; starts_at: Date | null; ends_at: Date | null; location: string | null; image_url: string | null;
}

export interface GamePlaySessionRow { id: string; started_at: Date; expires_at: Date }

export interface ListeningSessionRow {
  id: string; user_id: string; content_type: string; content_id: string | null; content_title: string | null;
  started_at: Date | null; last_heartbeat_at: Date | null; listened_seconds: number; points_awarded: number; metadata: unknown;
}

export interface AwardPointsInput {
  userId: string;
  amount: number;
  category: LedgerCategory;
  sourceType: string;
  sourceId: string | null;
  metadata: Record<string, unknown>;
  yearMonth: string;
  now: Date;
}

/** Raised by the adapter when a unique constraint rejects a write that a pre-check could not rule out. */
export class UniqueConstraintViolation extends Error {
  constructor(options?: ErrorOptions) {
    super('Unique constraint violation', options);
    this.name = 'UniqueConstraintViolation';
  }
}

/**
 * Operations available inside one atomic unit of work. Adapters run the work under
 * serializable isolation and may re-run it on serialization failures, so callers must
 * keep the callback free of side effects other than these calls.
 */
export interface GamificationTransaction {
  findActiveMarketItem(itemId: string): Promise<{ id: string; costPoints: number } | null>;
  /** Decrements a limited stock by one (unlimited stock stays NULL); false when nothing is left. */
  reserveMarketStock(itemId: string, now: Date): Promise<boolean>;
  /** Debits only when the balance covers the cost; returns the new balance or null when insufficient. */
  debitSpendablePoints(userId: string, amount: number, now: Date): Promise<number | null>;
  createMarketRedemption(input: { userId: string; itemId: string; costPoints: number; now: Date }): Promise<MarketRedemptionRow>;

  findClaimableQrReward(rewardId: string, now: Date): Promise<{ id: string; points: number } | null>;
  hasQrRewardClaim(rewardId: string, userId: string): Promise<boolean>;
  createQrRewardClaim(input: { rewardId: string; userId: string; points: number; now: Date }): Promise<void>;

  findActiveGame(gameId: string): Promise<{ id: string; pointRate: number; dailyPointLimit: number } | null>;
  createGameSession(input: { id: string; gameId: string; userId: string; startedAt: Date; expiresAt: Date }): Promise<GamePlaySessionRow>;
  findOpenGameSession(input: { sessionId: string; gameId: string; userId: string; now: Date }): Promise<{ id: string; startedAt: Date } | null>;
  /** Marks an unsubmitted session as submitted; false when another submission already consumed it. */
  markGameSessionSubmitted(sessionId: string, now: Date): Promise<boolean>;
  sumGamePointsAwarded(input: { userId: string; gameId: string; from: Date; to: Date }): Promise<number>;
  createGameScoreSubmission(input: {
    gameId: string; userId: string; score: number; pointsAwarded: number; sessionId: string; playDurationMs: number; now: Date;
  }): Promise<void>;

  findRecentListeningSession(input: { userId: string; contentType: string; contentId: string | null; since: Date }): Promise<ListeningSessionRow | null>;
  createListeningSession(input: { userId: string; contentType: string; contentId: string | null; contentTitle: string | null; now: Date }): Promise<ListeningSessionRow>;
  updateListeningSession(input: { id: string; listenedSeconds: number; pointsAwarded: number; contentTitle: string | null; now: Date }): Promise<ListeningSessionRow>;

  /** Adds to lifetime, spendable, monthly and category totals, appends a ledger row and bumps rank scores. */
  awardPoints(input: AwardPointsInput): Promise<void>;
}

export interface GamificationRepository {
  getProfile(userId: string): Promise<GamificationProfileRow | null>;
  getPoints(userId: string): Promise<UserPointsRow | null>;
  listActiveEventSummaries(limit: number): Promise<EventSummaryRow[]>;
  listActiveEvents(): Promise<EventRow[]>;
  listActiveGames(limit?: number): Promise<GameRow[]>;
  listActiveMarketItemSummaries(limit: number): Promise<MarketItemSummaryRow[]>;
  listActiveMarketItems(): Promise<MarketItemRow[]>;
  upsertEventRegistration(userId: string, eventId: string): Promise<EventRegistrationRow>;
  listTickets(userId: string): Promise<TicketRow[]>;
  findIssuableQrReward(rewardId: string, now: Date): Promise<{ id: string; endsAt: Date | null } | null>;
  runInTransaction<T>(work: (tx: GamificationTransaction) => Promise<T>): Promise<T>;
}
