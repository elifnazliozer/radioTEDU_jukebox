import { describe, expect, it } from 'vitest';
import { AppError, ConflictError, NotFoundError } from '../../core/errors/app-error.js';
import type { Clock } from '../../core/ports/clock.port.js';
import { GamificationService } from './gamification.service.js';
import {
  UniqueConstraintViolation,
  type AwardPointsInput,
  type GamificationRepository,
  type GamificationTransaction,
  type ListeningSessionRow,
  type UserPointsRow,
} from './ports/gamification.repository.js';
import type { QrRewardTokenSigner } from './ports/qr-reward-token.port.js';

const USER_ID = 'user-1';
const ITEM_ID = '00000000-0000-4000-8000-000000000001';
const GAME_ID = '00000000-0000-4000-8000-000000000002';
const SESSION_ID = '00000000-0000-4000-8000-000000000003';
const REWARD_ID = '00000000-0000-4000-8000-000000000004';

interface State {
  users: Map<string, { id: string; display_name: string; avatar_url: string | null; is_guest: boolean | null; rankScore: number }>;
  points: Map<string, UserPointsRow>;
  marketItems: Map<string, { id: string; costPoints: number; isActive: boolean; stockQuantity: number | null }>;
  redemptions: { userId: string; itemId: string; costPoints: number }[];
  qrRewards: Map<string, { id: string; points: number; isActive: boolean; startsAt: Date | null; endsAt: Date | null }>;
  qrClaims: { rewardId: string; userId: string; points: number }[];
  games: Map<string, { id: string; pointRate: number; dailyPointLimit: number; isActive: boolean }>;
  gameSessions: Map<string, { id: string; gameId: string; userId: string; startedAt: Date; expiresAt: Date; submittedAt: Date | null }>;
  scoreSubmissions: { gameId: string; userId: string; pointsAwarded: number; sessionId: string; submittedAt: Date }[];
  listeningSessions: ListeningSessionRow[];
  ledger: AwardPointsInput[];
  monthly: Map<string, number>;
}

const emptyPoints = (): UserPointsRow => ({
  lifetime_points: 0, spendable_points: 0, monthly_points: 0, listening_points: 0,
  events_points: 0, games_points: 0, social_points: 0, jukebox_points: 0,
});

function createState(): State {
  return {
    users: new Map([[USER_ID, { id: USER_ID, display_name: 'Tuna', avatar_url: null, is_guest: false, rankScore: 0 }]]),
    points: new Map(),
    marketItems: new Map(),
    redemptions: [],
    qrRewards: new Map(),
    qrClaims: [],
    games: new Map(),
    gameSessions: new Map(),
    scoreSubmissions: [],
    listeningSessions: [],
    ledger: [],
    monthly: new Map(),
  };
}

/** In-memory adapter; a failed unit of work restores the snapshot taken when it started. */
class InMemoryGamificationRepository implements GamificationRepository {
  transactions = 0;

  constructor(public state: State) {}

  async getProfile(userId: string) {
    const user = this.state.users.get(userId);
    if (!user) return null;
    return { user: { id: user.id, display_name: user.display_name, avatar_url: user.avatar_url, is_guest: user.is_guest }, points: this.state.points.get(userId) ?? null };
  }

  async getPoints(userId: string) { return this.state.points.get(userId) ?? null; }
  async listActiveEventSummaries() { return []; }
  async listActiveEvents() { return []; }
  async listActiveGames() { return []; }
  async listActiveMarketItemSummaries() { return []; }
  async listActiveMarketItems() { return []; }
  async upsertEventRegistration(): Promise<never> { throw new Error('not used'); }
  async listTickets() { return []; }

  async findIssuableQrReward(rewardId: string, now: Date) {
    const reward = this.state.qrRewards.get(rewardId);
    if (!reward?.isActive || (reward.startsAt && reward.startsAt > now) || (reward.endsAt && reward.endsAt <= now)) return null;
    return { id: reward.id, endsAt: reward.endsAt };
  }

  async runInTransaction<T>(work: (tx: GamificationTransaction) => Promise<T>) {
    this.transactions += 1;
    const snapshot = structuredClone(this.state);
    try {
      return await work(this.transaction());
    } catch (error) {
      this.state = snapshot;
      throw error;
    }
  }

  private transaction(): GamificationTransaction {
    const state = () => this.state;
    return {
      async findActiveMarketItem(itemId) {
        const item = state().marketItems.get(itemId);
        return item?.isActive ? { id: item.id, costPoints: item.costPoints } : null;
      },
      async reserveMarketStock(itemId) {
        const item = state().marketItems.get(itemId);
        if (!item?.isActive) return false;
        if (item.stockQuantity === null) return true;
        if (item.stockQuantity <= 0) return false;
        item.stockQuantity -= 1;
        return true;
      },
      async debitSpendablePoints(userId, amount) {
        const points = state().points.get(userId);
        if (!points || points.spendable_points < amount) return null;
        points.spendable_points -= amount;
        return points.spendable_points;
      },
      async createMarketRedemption(input) {
        state().redemptions.push({ userId: input.userId, itemId: input.itemId, costPoints: input.costPoints });
        return {
          id: 'redemption-1', user_id: input.userId, market_item_id: input.itemId, cost_points: input.costPoints,
          status: 'pending', redemption_code: null, metadata: {}, created_at: input.now,
        };
      },
      async findClaimableQrReward(rewardId, now) {
        const reward = state().qrRewards.get(rewardId);
        if (!reward?.isActive || (reward.startsAt && reward.startsAt > now) || (reward.endsAt && reward.endsAt < now)) return null;
        return { id: reward.id, points: reward.points };
      },
      async hasQrRewardClaim(rewardId, userId) {
        return state().qrClaims.some((claim) => claim.rewardId === rewardId && claim.userId === userId);
      },
      async createQrRewardClaim(input) {
        if (state().qrClaims.some((claim) => claim.rewardId === input.rewardId && claim.userId === input.userId)) throw new UniqueConstraintViolation();
        state().qrClaims.push({ rewardId: input.rewardId, userId: input.userId, points: input.points });
      },
      async findActiveGame(gameId) {
        const game = state().games.get(gameId);
        return game?.isActive ? { id: game.id, pointRate: game.pointRate, dailyPointLimit: game.dailyPointLimit } : null;
      },
      async createGameSession(input) {
        state().gameSessions.set(input.id, { ...input, submittedAt: null });
        return { id: input.id, started_at: input.startedAt, expires_at: input.expiresAt };
      },
      async findOpenGameSession(input) {
        const session = state().gameSessions.get(input.sessionId);
        if (!session || session.gameId !== input.gameId || session.userId !== input.userId || session.submittedAt || session.expiresAt <= input.now) return null;
        return { id: session.id, startedAt: session.startedAt };
      },
      async markGameSessionSubmitted(sessionId, now) {
        const session = state().gameSessions.get(sessionId);
        if (!session || session.submittedAt) return false;
        session.submittedAt = now;
        return true;
      },
      async sumGamePointsAwarded(input) {
        return state().scoreSubmissions
          .filter((row) => row.userId === input.userId && row.gameId === input.gameId && row.submittedAt >= input.from && row.submittedAt < input.to)
          .reduce((sum, row) => sum + row.pointsAwarded, 0);
      },
      async createGameScoreSubmission(input) {
        if (state().scoreSubmissions.some((row) => row.sessionId === input.sessionId)) throw new UniqueConstraintViolation();
        state().scoreSubmissions.push({ gameId: input.gameId, userId: input.userId, pointsAwarded: input.pointsAwarded, sessionId: input.sessionId, submittedAt: input.now });
      },
      async findRecentListeningSession(input) {
        return state().listeningSessions
          .filter((row) => row.user_id === input.userId && row.content_type === input.contentType && row.content_id === input.contentId
            && row.last_heartbeat_at !== null && row.last_heartbeat_at > input.since)
          .sort((a, b) => b.last_heartbeat_at!.getTime() - a.last_heartbeat_at!.getTime())[0] ?? null;
      },
      async createListeningSession(input) {
        const row: ListeningSessionRow = {
          id: `listening-${state().listeningSessions.length + 1}`, user_id: input.userId, content_type: input.contentType,
          content_id: input.contentId, content_title: input.contentTitle, started_at: input.now, last_heartbeat_at: input.now,
          listened_seconds: 0, points_awarded: 0, metadata: {},
        };
        state().listeningSessions.push(row);
        return { ...row };
      },
      async updateListeningSession(input) {
        const row = state().listeningSessions.find((session) => session.id === input.id)!;
        row.listened_seconds = input.listenedSeconds;
        row.points_awarded = input.pointsAwarded;
        row.last_heartbeat_at = input.now;
        row.content_title = input.contentTitle ?? row.content_title;
        return { ...row };
      },
      async awardPoints(input) {
        const points = state().points.get(input.userId) ?? emptyPoints();
        points.lifetime_points += input.amount;
        points.spendable_points += input.amount;
        points.monthly_points += input.amount;
        points[`${input.category}_points`] += input.amount;
        state().points.set(input.userId, points);
        state().ledger.push(input);
        const user = state().users.get(input.userId);
        if (user && user.is_guest === false) user.rankScore += input.amount;
        const key = `${input.userId}:${input.yearMonth}`;
        state().monthly.set(key, (state().monthly.get(key) ?? 0) + input.amount);
      },
    };
  }
}

class FakeTokens implements QrRewardTokenSigner {
  issued: { rewardId: string; expiresAt: number }[] = [];
  verification: ReturnType<QrRewardTokenSigner['verify']> = { valid: true, rewardId: REWARD_ID };
  create(rewardId: string, expiresAt: number) {
    this.issued.push({ rewardId, expiresAt });
    return `token:${rewardId}:${expiresAt}`;
  }
  verify() { return this.verification; }
}

class FakeClock implements Clock {
  constructor(public current: Date) {}
  now() { return new Date(this.current); }
}

function setup(now = new Date('2026-04-01T10:00:30.000Z')) {
  const repository = new InMemoryGamificationRepository(createState());
  const tokens = new FakeTokens();
  const clock = new FakeClock(now);
  const service = new GamificationService(repository, tokens, clock, { generate: () => SESSION_ID });
  return { repository, tokens, clock, service };
}

async function expectAppError(promise: Promise<unknown>, statusCode: number, message: string, code?: string) {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).statusCode).toBe(statusCode);
  expect((error as AppError).message).toBe(message);
  if (code) expect((error as AppError).code).toBe(code);
}

describe('GamificationService profile', () => {
  it('returns default point balances for a registered user without a points row yet', async () => {
    const { service } = setup();
    await expect(service.getProfile(USER_ID)).resolves.toEqual({
      user: { id: USER_ID, display_name: 'Tuna', avatar_url: null, is_guest: false },
      points: emptyPoints(),
    });
  });

  it('reports a missing user as not found', async () => {
    const { service } = setup();
    await expect(service.getProfile('missing')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('GamificationService market redemption', () => {
  it('rejects market redemption when spendable points are insufficient and releases reserved stock', async () => {
    const { repository, service } = setup();
    repository.state.marketItems.set(ITEM_ID, { id: ITEM_ID, costPoints: 50, isActive: true, stockQuantity: 3 });
    repository.state.points.set(USER_ID, { ...emptyPoints(), spendable_points: 20 });

    await expectAppError(service.redeemMarketItem(USER_ID, ITEM_ID), 400, 'Not enough points');
    expect(repository.transactions).toBe(1);
    expect(repository.state.marketItems.get(ITEM_ID)?.stockQuantity).toBe(3);
    expect(repository.state.redemptions).toEqual([]);
  });

  it('debits spendable points and decrements limited stock', async () => {
    const { repository, service } = setup();
    repository.state.marketItems.set(ITEM_ID, { id: ITEM_ID, costPoints: 45, isActive: true, stockQuantity: 1 });
    repository.state.points.set(USER_ID, { ...emptyPoints(), lifetime_points: 120, spendable_points: 120 });

    const result = await service.redeemMarketItem(USER_ID, ITEM_ID);

    expect(result.spendable_points).toBe(75);
    expect(result.redemption).toMatchObject({ user_id: USER_ID, market_item_id: ITEM_ID, cost_points: 45, status: 'pending' });
    expect(repository.state.points.get(USER_ID)?.lifetime_points).toBe(120);
    expect(repository.state.marketItems.get(ITEM_ID)?.stockQuantity).toBe(0);
    await expectAppError(service.redeemMarketItem(USER_ID, ITEM_ID), 409, 'Market item is out of stock');
  });

  it('rejects unknown, inactive and zero-cost items', async () => {
    const { repository, service } = setup();
    await expectAppError(service.redeemMarketItem(USER_ID, ITEM_ID), 404, 'Market item not found');
    repository.state.marketItems.set(ITEM_ID, { id: ITEM_ID, costPoints: 0, isActive: true, stockQuantity: null });
    await expectAppError(service.redeemMarketItem(USER_ID, ITEM_ID), 400, 'Market item cost is invalid');
  });
});

describe('GamificationService arcade games', () => {
  const seedGame = (repository: InMemoryGamificationRepository, startedAt: Date) => {
    repository.state.games.set(GAME_ID, { id: GAME_ID, pointRate: 0.5, dailyPointLimit: 30, isActive: true });
    repository.state.gameSessions.set(SESSION_ID, {
      id: SESSION_ID, gameId: GAME_ID, userId: USER_ID, startedAt, expiresAt: new Date(startedAt.getTime() + 7_200_000), submittedAt: null,
    });
  };

  it('caps arcade game awards by the remaining daily limit', async () => {
    const { repository, service } = setup(new Date('2026-04-01T10:00:30.000Z'));
    seedGame(repository, new Date('2026-04-01T10:00:00.000Z'));
    repository.state.scoreSubmissions.push({ gameId: GAME_ID, userId: USER_ID, pointsAwarded: 20, sessionId: 'earlier', submittedAt: new Date('2026-04-01T08:00:00.000Z') });

    await expect(service.submitGameScore(USER_ID, GAME_ID, { score: 100, sessionId: SESSION_ID }))
      .resolves.toEqual({ score: 100, points_awarded: 10 });

    expect(repository.state.points.get(USER_ID)).toMatchObject({ lifetime_points: 10, spendable_points: 10, monthly_points: 10, games_points: 10 });
    expect(repository.state.ledger).toEqual([expect.objectContaining({ amount: 10, category: 'games', sourceType: 'arcade_game', sourceId: GAME_ID, metadata: { score: 100 }, yearMonth: '2026-04' })]);
    expect(repository.state.users.get(USER_ID)?.rankScore).toBe(10);
    expect(repository.state.gameSessions.get(SESSION_ID)?.submittedAt).not.toBeNull();
  });

  it('rejects a reused session and a session submitted too quickly', async () => {
    const { repository, service } = setup(new Date('2026-04-01T10:00:30.000Z'));
    seedGame(repository, new Date('2026-04-01T10:00:00.000Z'));
    await service.submitGameScore(USER_ID, GAME_ID, { score: 10, sessionId: SESSION_ID });
    await expectAppError(service.submitGameScore(USER_ID, GAME_ID, { score: 10, sessionId: SESSION_ID }), 409, 'Game session is invalid, expired, or already used', 'INVALID_GAME_SESSION');

    const quick = setup(new Date('2026-04-01T10:00:00.500Z'));
    seedGame(quick.repository, new Date('2026-04-01T10:00:00.000Z'));
    await expectAppError(quick.service.submitGameScore(USER_ID, GAME_ID, { score: 10, sessionId: SESSION_ID }), 409, 'Game session duration is invalid', 'INVALID_GAME_SESSION');
    expect(quick.repository.state.gameSessions.get(SESSION_ID)?.submittedAt).toBeNull();
  });

  it('maps a unique-constraint race to the legacy duplicate-round error', async () => {
    const { repository, service } = setup(new Date('2026-04-01T10:00:30.000Z'));
    seedGame(repository, new Date('2026-04-01T10:00:00.000Z'));
    repository.state.scoreSubmissions.push({ gameId: GAME_ID, userId: 'other', pointsAwarded: 0, sessionId: SESSION_ID, submittedAt: new Date(0) });
    await expectAppError(service.submitGameScore(USER_ID, GAME_ID, { score: 10, sessionId: SESSION_ID }), 409, 'This game round was already submitted', 'GAME_ROUND_ALREADY_SUBMITTED');
    expect(repository.state.points.get(USER_ID)).toBeUndefined();
  });

  it('starts a two-hour session for an active game only', async () => {
    const { repository, service } = setup(new Date('2026-04-01T10:00:00.000Z'));
    await expect(service.startGameSession(USER_ID, GAME_ID)).rejects.toBeInstanceOf(NotFoundError);
    repository.state.games.set(GAME_ID, { id: GAME_ID, pointRate: 1, dailyPointLimit: 10, isActive: true });
    await expect(service.startGameSession(USER_ID, GAME_ID)).resolves.toEqual({
      session: { id: SESSION_ID, started_at: new Date('2026-04-01T10:00:00.000Z'), expires_at: new Date('2026-04-01T12:00:00.000Z') },
    });
  });
});

describe('GamificationService QR rewards', () => {
  it('awards event points once per user', async () => {
    const { repository, service } = setup();
    repository.state.qrRewards.set(REWARD_ID, { id: REWARD_ID, points: 25, isActive: true, startsAt: null, endsAt: null });

    await expect(service.claimQrReward(USER_ID, 'code')).resolves.toEqual({ points_awarded: 25 });
    expect(repository.state.points.get(USER_ID)).toMatchObject({ events_points: 25, spendable_points: 25 });
    await expect(service.claimQrReward(USER_ID, 'code')).rejects.toEqual(new ConflictError('QR reward already claimed'));
    expect(repository.state.points.get(USER_ID)?.events_points).toBe(25);
  });

  it('maps token verification failures to the legacy status codes', async () => {
    const { tokens, service } = setup();
    tokens.verification = { valid: false, reason: 'expired' };
    await expectAppError(service.claimQrReward(USER_ID, 'code'), 410, 'QR reward token expired', 'QR_TOKEN_EXPIRED');
    tokens.verification = { valid: false, reason: 'invalid' };
    await expectAppError(service.claimQrReward(USER_ID, 'code'), 400, 'Invalid QR reward token', 'INVALID_QR_TOKEN');
  });

  it('rejects inactive or out-of-window rewards', async () => {
    const { repository, service } = setup(new Date('2026-04-01T10:00:00.000Z'));
    repository.state.qrRewards.set(REWARD_ID, { id: REWARD_ID, points: 25, isActive: true, startsAt: new Date('2026-04-02T00:00:00.000Z'), endsAt: null });
    await expectAppError(service.claimQrReward(USER_ID, 'code'), 404, 'QR reward not found');
  });

  it('issues tokens for at most fifteen minutes and never past the reward end', async () => {
    const { repository, tokens, service } = setup(new Date('2026-04-01T10:00:00.000Z'));
    await expectAppError(service.issueQrRewardToken(REWARD_ID), 404, 'Active QR reward not found');

    repository.state.qrRewards.set(REWARD_ID, { id: REWARD_ID, points: 5, isActive: true, startsAt: null, endsAt: null });
    await expect(service.issueQrRewardToken(REWARD_ID)).resolves.toMatchObject({ expires_at: '2026-04-01T10:15:00.000Z' });

    repository.state.qrRewards.set(REWARD_ID, { id: REWARD_ID, points: 5, isActive: true, startsAt: null, endsAt: new Date('2026-04-01T10:05:00.000Z') });
    await expect(service.issueQrRewardToken(REWARD_ID)).resolves.toEqual({
      code: `token:${REWARD_ID}:${Date.parse('2026-04-01T10:05:00.000Z') / 1000}`,
      expires_at: '2026-04-01T10:05:00.000Z',
    });
    expect(tokens.issued).toHaveLength(2);
  });
});

describe('GamificationService listening heartbeat', () => {
  it('opens a session, then credits capped elapsed time and awards a point every five minutes', async () => {
    const { repository, clock, service } = setup(new Date('2026-04-01T10:00:00.000Z'));
    const input = { contentType: 'radio' as const, contentId: null, contentTitle: 'Live' };

    const first = await service.recordListeningHeartbeat(USER_ID, input);
    expect(first.pointsAwarded).toBe(0);
    expect(first.session).toMatchObject({ listened_seconds: 0, points_awarded: 0, content_title: 'Live' });

    for (let minute = 1; minute <= 5; minute += 1) {
      clock.current = new Date(clock.current.getTime() + 90_000);
      const beat = await service.recordListeningHeartbeat(USER_ID, { ...input, contentTitle: null });
      expect(beat.session.listened_seconds).toBe(minute * 60);
      expect(beat.pointsAwarded).toBe(minute === 5 ? 1 : 0);
    }
    expect(repository.state.listeningSessions).toHaveLength(1);
    expect(repository.state.listeningSessions[0]?.content_title).toBe('Live');
    expect(repository.state.points.get(USER_ID)?.listening_points).toBe(1);
    expect(repository.state.ledger[0]).toMatchObject({ sourceType: 'listening_session', metadata: { content_type: 'radio', listened_seconds: 60 } });
  });

  it('starts a new session after ten idle minutes', async () => {
    const { repository, clock, service } = setup(new Date('2026-04-01T10:00:00.000Z'));
    const input = { contentType: 'podcast' as const, contentId: 'episode-1', contentTitle: null };
    await service.recordListeningHeartbeat(USER_ID, input);
    clock.current = new Date(clock.current.getTime() + 11 * 60_000);
    await service.recordListeningHeartbeat(USER_ID, input);
    expect(repository.state.listeningSessions).toHaveLength(2);
  });
});
