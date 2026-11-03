import { AppError, ConflictError, NotFoundError } from '../../core/errors/app-error.js';
import type { Clock } from '../../core/ports/clock.port.js';
import type { IdGenerator } from '../../core/ports/id-generator.port.js';
import {
  GAME_SESSION_MAX_ELAPSED_MS,
  GAME_SESSION_MIN_ELAPSED_MS,
  GAME_SESSION_TTL_MS,
  LISTENING_SESSION_IDLE_MS,
  QR_TOKEN_TTL_SECONDS,
  getDayKeyWindow,
  getGameAwardedPoints,
  getIstanbulDayKey,
  getIstanbulYearMonth,
  getListeningProgress,
  normalizeLedgerCategory,
  type LedgerCategory,
} from './gamification-rules.js';
import {
  UniqueConstraintViolation,
  type GamificationRepository,
  type GamificationTransaction,
  type UserPointsRow,
} from './ports/gamification.repository.js';
import type { QrRewardTokenSigner } from './ports/qr-reward-token.port.js';

const HOME_LIST_LIMIT = 5;

const EMPTY_POINTS: UserPointsRow = {
  lifetime_points: 0,
  spendable_points: 0,
  monthly_points: 0,
  listening_points: 0,
  events_points: 0,
  games_points: 0,
  social_points: 0,
  jukebox_points: 0,
};

export interface ListeningHeartbeatInput {
  contentType: 'radio' | 'podcast';
  contentId: string | null;
  contentTitle: string | null;
}

export class GamificationService {
  constructor(
    private readonly repository: GamificationRepository,
    private readonly tokens: QrRewardTokenSigner,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async getProfile(userId: string) {
    const row = await this.repository.getProfile(userId);
    if (!row) throw new NotFoundError('User not found');
    return {
      user: { ...row.user, is_guest: Boolean(row.user.is_guest) },
      points: row.points ?? EMPTY_POINTS,
    };
  }

  async getHome(userId: string) {
    const [points, events, games, market] = await Promise.all([
      this.repository.getPoints(userId),
      this.repository.listActiveEventSummaries(HOME_LIST_LIMIT),
      this.repository.listActiveGames(HOME_LIST_LIMIT),
      this.repository.listActiveMarketItemSummaries(HOME_LIST_LIMIT),
    ]);
    return { points: points ?? EMPTY_POINTS, events, games, market };
  }

  async listMarket() {
    return { items: await this.repository.listActiveMarketItems() };
  }

  async redeemMarketItem(userId: string, itemId: string) {
    const now = this.clock.now();
    return this.repository.runInTransaction(async (tx) => {
      const item = await tx.findActiveMarketItem(itemId);
      if (!item) throw new NotFoundError('Market item not found');
      if (item.costPoints <= 0) throw new AppError('Market item cost is invalid', 400, 'MARKET_ITEM_COST_INVALID');
      if (!await tx.reserveMarketStock(item.id, now)) throw new ConflictError('Market item is out of stock');
      const spendablePoints = await tx.debitSpendablePoints(userId, item.costPoints, now);
      if (spendablePoints === null) throw new AppError('Not enough points', 400, 'INSUFFICIENT_POINTS');
      const redemption = await tx.createMarketRedemption({ userId, itemId: item.id, costPoints: item.costPoints, now });
      return { redemption, spendable_points: spendablePoints };
    });
  }

  async listEvents() {
    return { events: await this.repository.listActiveEvents() };
  }

  async registerForEvent(userId: string, eventId: string) {
    return { registration: await this.repository.upsertEventRegistration(userId, eventId) };
  }

  async listTickets(userId: string) {
    return { tickets: await this.repository.listTickets(userId) };
  }

  async claimQrReward(userId: string, code: string) {
    const now = this.clock.now();
    const token = this.tokens.verify(code, Math.floor(now.getTime() / 1000));
    if (!token.valid) {
      if (token.reason === 'expired') throw new AppError('QR reward token expired', 410, 'QR_TOKEN_EXPIRED');
      throw new AppError('Invalid QR reward token', 400, 'INVALID_QR_TOKEN');
    }
    try {
      const pointsAwarded = await this.repository.runInTransaction(async (tx) => {
        const reward = await tx.findClaimableQrReward(token.rewardId, now);
        if (!reward) throw new NotFoundError('QR reward not found');
        if (await tx.hasQrRewardClaim(reward.id, userId)) throw new ConflictError('QR reward already claimed');
        await tx.createQrRewardClaim({ rewardId: reward.id, userId, points: reward.points, now });
        await this.awardPoints(tx, { userId, amount: reward.points, category: 'events', sourceType: 'qr_reward', sourceId: reward.id, now });
        return reward.points;
      });
      return { points_awarded: pointsAwarded };
    } catch (error) {
      if (error instanceof UniqueConstraintViolation) throw new ConflictError('QR reward already claimed');
      throw error;
    }
  }

  async issueQrRewardToken(rewardId: string) {
    const now = this.clock.now();
    const reward = await this.repository.findIssuableQrReward(rewardId, now);
    if (!reward) throw new NotFoundError('Active QR reward not found');
    const nowSeconds = Math.floor(now.getTime() / 1000);
    let expiresAt = nowSeconds + QR_TOKEN_TTL_SECONDS;
    if (reward.endsAt) expiresAt = Math.min(expiresAt, Math.floor(reward.endsAt.getTime() / 1000));
    if (expiresAt <= nowSeconds) throw new ConflictError('QR reward is no longer active');
    return { code: this.tokens.create(reward.id, expiresAt), expires_at: new Date(expiresAt * 1000).toISOString() };
  }

  async listGames() {
    return { games: await this.repository.listActiveGames() };
  }

  async startGameSession(userId: string, gameId: string) {
    const sessionId = this.ids.generate();
    const now = this.clock.now();
    const session = await this.repository.runInTransaction(async (tx) => {
      if (!await tx.findActiveGame(gameId)) return null;
      return tx.createGameSession({ id: sessionId, gameId, userId, startedAt: now, expiresAt: new Date(now.getTime() + GAME_SESSION_TTL_MS) });
    });
    if (!session) throw new NotFoundError('Game not found');
    return { session };
  }

  async submitGameScore(userId: string, gameId: string, input: { score: number; sessionId: string }) {
    const now = this.clock.now();
    const { from, to } = getDayKeyWindow(getIstanbulDayKey(now));
    try {
      const submission = await this.repository.runInTransaction(async (tx) => {
        const game = await tx.findActiveGame(gameId);
        if (!game) return null;

        const session = await tx.findOpenGameSession({ sessionId: input.sessionId, gameId: game.id, userId, now });
        if (!session) return { error: 'session_invalid' as const };
        const elapsedMs = Math.floor(now.getTime() - session.startedAt.getTime());
        if (elapsedMs < GAME_SESSION_MIN_ELAPSED_MS || elapsedMs > GAME_SESSION_MAX_ELAPSED_MS) {
          return { error: 'session_duration_invalid' as const };
        }
        if (!await tx.markGameSessionSubmitted(session.id, now)) return { error: 'session_invalid' as const };

        const awardedToday = await tx.sumGamePointsAwarded({ userId, gameId: game.id, from, to });
        const remainingDailyLimit = Math.max(0, game.dailyPointLimit - awardedToday);
        const pointsAwarded = Math.min(
          getGameAwardedPoints({ score: input.score, pointRate: game.pointRate, dailyLimit: game.dailyPointLimit }),
          remainingDailyLimit,
        );
        if (pointsAwarded > 0) {
          await this.awardPoints(tx, {
            userId, amount: pointsAwarded, category: 'games', sourceType: 'arcade_game', sourceId: game.id, metadata: { score: input.score }, now,
          });
        }
        await tx.createGameScoreSubmission({
          gameId: game.id, userId, score: input.score, pointsAwarded, sessionId: session.id, playDurationMs: elapsedMs, now,
        });
        return { score: input.score, pointsAwarded };
      });

      if (!submission) throw new NotFoundError('Game not found');
      if ('error' in submission) {
        throw new AppError(
          submission.error === 'session_invalid' ? 'Game session is invalid, expired, or already used' : 'Game session duration is invalid',
          409,
          'INVALID_GAME_SESSION',
        );
      }
      return { score: submission.score, points_awarded: submission.pointsAwarded };
    } catch (error) {
      if (error instanceof UniqueConstraintViolation) {
        throw new AppError('This game round was already submitted', 409, 'GAME_ROUND_ALREADY_SUBMITTED');
      }
      throw error;
    }
  }

  async recordListeningHeartbeat(userId: string, input: ListeningHeartbeatInput) {
    const now = this.clock.now();
    return this.repository.runInTransaction(async (tx) => {
      const session = await tx.findRecentListeningSession({
        userId, contentType: input.contentType, contentId: input.contentId, since: new Date(now.getTime() - LISTENING_SESSION_IDLE_MS),
      });
      if (!session) {
        const created = await tx.createListeningSession({ userId, contentType: input.contentType, contentId: input.contentId, contentTitle: input.contentTitle, now });
        return { session: created, pointsAwarded: 0 };
      }

      const progress = getListeningProgress({
        previousSeconds: session.listened_seconds,
        previousPoints: session.points_awarded,
        lastHeartbeatAt: session.last_heartbeat_at,
        now,
      });
      const updated = await tx.updateListeningSession({
        id: session.id, listenedSeconds: progress.listenedSeconds, pointsAwarded: progress.totalPoints, contentTitle: input.contentTitle, now,
      });
      if (progress.pointsAwarded > 0) {
        await this.awardPoints(tx, {
          userId,
          amount: progress.pointsAwarded,
          category: 'listening',
          sourceType: 'listening_session',
          sourceId: session.id,
          metadata: { content_type: input.contentType, listened_seconds: progress.elapsedSeconds },
          now,
        });
      }
      // `pointsAwarded` is camelCase in the legacy response; kept for client compatibility.
      return { session: updated, pointsAwarded: progress.pointsAwarded };
    });
  }

  private async awardPoints(tx: GamificationTransaction, params: {
    userId: string; amount: number; category: LedgerCategory; sourceType: string; sourceId?: string | null;
    metadata?: Record<string, unknown> | null; now: Date;
  }) {
    const amount = Math.floor(params.amount);
    if (!params.userId || amount <= 0) return { awarded: 0 };
    await tx.awardPoints({
      userId: params.userId,
      amount,
      category: normalizeLedgerCategory(params.category),
      sourceType: params.sourceType,
      sourceId: params.sourceId ?? null,
      metadata: params.metadata ?? {},
      yearMonth: getIstanbulYearMonth(params.now),
      now: params.now,
    });
    return { awarded: amount };
  }
}
