import type { Prisma, PrismaClient } from '../../../../generated/prisma/client.js';
import type { LedgerCategory } from '../gamification-rules.js';
import {
  UniqueConstraintViolation,
  type GamificationRepository,
  type GamificationTransaction,
  type ListeningSessionRow,
  type UserPointsRow,
} from '../ports/gamification.repository.js';

const MAX_TRANSACTION_ATTEMPTS = 3;

const errorCode = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : undefined;

const pointsSelect = {
  lifetimePoints: true, spendablePoints: true, monthlyPoints: true, listeningPoints: true,
  eventsPoints: true, gamesPoints: true, socialPoints: true, jukeboxPoints: true,
} as const;

function toPointsRow(row: Prisma.UserPointsGetPayload<{ select: typeof pointsSelect }>): UserPointsRow {
  return {
    lifetime_points: row.lifetimePoints,
    spendable_points: row.spendablePoints,
    monthly_points: row.monthlyPoints,
    listening_points: row.listeningPoints,
    events_points: row.eventsPoints,
    games_points: row.gamesPoints,
    social_points: row.socialPoints,
    jukebox_points: row.jukeboxPoints,
  };
}

const eventSummarySelect = {
  id: true, title: true, description: true, startsAt: true, endsAt: true, location: true, imageUrl: true, checkInPoints: true,
} as const;

function toEventSummaryRow(row: Prisma.AppEventGetPayload<{ select: typeof eventSummarySelect }>) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    starts_at: row.startsAt,
    ends_at: row.endsAt,
    location: row.location,
    image_url: row.imageUrl,
    check_in_points: row.checkInPoints,
  };
}

const marketSummarySelect = {
  id: true, title: true, description: true, itemKind: true, costPoints: true, imageUrl: true, stockQuantity: true,
} as const;

function toMarketSummaryRow(row: Prisma.MarketItemGetPayload<{ select: typeof marketSummarySelect }>) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    item_kind: row.itemKind,
    cost_points: row.costPoints,
    image_url: row.imageUrl,
    stock_quantity: row.stockQuantity,
  };
}

function toListeningSessionRow(row: Prisma.ListeningSessionGetPayload<object>): ListeningSessionRow {
  return {
    id: row.id,
    user_id: row.userId,
    content_type: row.contentType,
    content_id: row.contentId,
    content_title: row.contentTitle,
    started_at: row.startedAt,
    last_heartbeat_at: row.lastHeartbeatAt,
    listened_seconds: row.listenedSeconds,
    points_awarded: row.pointsAwarded,
    metadata: row.metadata,
  };
}

const categoryColumn: Record<LedgerCategory, 'listeningPoints' | 'eventsPoints' | 'gamesPoints' | 'socialPoints' | 'jukeboxPoints'> = {
  listening: 'listeningPoints',
  events: 'eventsPoints',
  games: 'gamesPoints',
  social: 'socialPoints',
  jukebox: 'jukeboxPoints',
};

// Legacy serialized NUMERIC(10,4) through `pg`, which yields fixed-scale strings such as "0.5000".
const decimalToLegacyString = (value: Prisma.Decimal) => value.toFixed(4);

class PrismaGamificationTransaction implements GamificationTransaction {
  constructor(private readonly tx: Prisma.TransactionClient) {}

  async findActiveMarketItem(itemId: string) {
    return this.tx.marketItem.findFirst({ where: { id: itemId, isActive: true }, select: { id: true, costPoints: true } });
  }

  async reserveMarketStock(itemId: string, now: Date) {
    const unlimited = await this.tx.marketItem.updateMany({
      where: { id: itemId, isActive: true, stockQuantity: null },
      data: { updatedAt: now },
    });
    if (unlimited.count > 0) return true;
    const limited = await this.tx.marketItem.updateMany({
      where: { id: itemId, isActive: true, stockQuantity: { gt: 0 } },
      data: { stockQuantity: { decrement: 1 }, updatedAt: now },
    });
    return limited.count > 0;
  }

  async debitSpendablePoints(userId: string, amount: number, now: Date) {
    const debited = await this.tx.userPoints.updateMany({
      where: { userId, spendablePoints: { gte: amount } },
      data: { spendablePoints: { decrement: amount }, updatedAt: now },
    });
    if (debited.count === 0) return null;
    const row = await this.tx.userPoints.findUnique({ where: { userId }, select: { spendablePoints: true } });
    return row?.spendablePoints ?? 0;
  }

  async createMarketRedemption(input: { userId: string; itemId: string; costPoints: number; now: Date }) {
    const row = await this.tx.marketRedemption.create({
      data: { userId: input.userId, marketItemId: input.itemId, costPoints: input.costPoints, status: 'pending', createdAt: input.now },
    });
    return {
      id: row.id,
      user_id: row.userId,
      market_item_id: row.marketItemId,
      cost_points: row.costPoints,
      status: row.status,
      redemption_code: row.redemptionCode,
      metadata: row.metadata,
      created_at: row.createdAt,
    };
  }

  async findClaimableQrReward(rewardId: string, now: Date) {
    return this.tx.qrReward.findFirst({
      where: {
        id: rewardId,
        isActive: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
        ],
      },
      select: { id: true, points: true },
    });
  }

  async hasQrRewardClaim(rewardId: string, userId: string) {
    const claim = await this.tx.qrRewardClaim.findUnique({
      where: { qrRewardId_userId: { qrRewardId: rewardId, userId } },
      select: { id: true },
    });
    return claim !== null;
  }

  async createQrRewardClaim(input: { rewardId: string; userId: string; points: number; now: Date }) {
    await this.tx.qrRewardClaim.create({
      data: { qrRewardId: input.rewardId, userId: input.userId, pointsAwarded: input.points, claimedAt: input.now },
    });
  }

  async findActiveGame(gameId: string) {
    const game = await this.tx.arcadeGame.findFirst({
      where: { id: gameId, isActive: true },
      select: { id: true, pointRate: true, dailyPointLimit: true },
    });
    return game ? { id: game.id, pointRate: game.pointRate.toNumber(), dailyPointLimit: game.dailyPointLimit } : null;
  }

  async createGameSession(input: { id: string; gameId: string; userId: string; startedAt: Date; expiresAt: Date }) {
    const row = await this.tx.gamePlaySession.create({
      data: input,
      select: { id: true, startedAt: true, expiresAt: true },
    });
    return { id: row.id, started_at: row.startedAt, expires_at: row.expiresAt };
  }

  async findOpenGameSession(input: { sessionId: string; gameId: string; userId: string; now: Date }) {
    return this.tx.gamePlaySession.findFirst({
      where: { id: input.sessionId, gameId: input.gameId, userId: input.userId, submittedAt: null, expiresAt: { gt: input.now } },
      select: { id: true, startedAt: true },
    });
  }

  async markGameSessionSubmitted(sessionId: string, now: Date) {
    const updated = await this.tx.gamePlaySession.updateMany({
      where: { id: sessionId, submittedAt: null },
      data: { submittedAt: now },
    });
    return updated.count > 0;
  }

  async sumGamePointsAwarded(input: { userId: string; gameId: string; from: Date; to: Date }) {
    const result = await this.tx.gameScoreSubmission.aggregate({
      where: { userId: input.userId, gameId: input.gameId, submittedAt: { gte: input.from, lt: input.to } },
      _sum: { pointsAwarded: true },
    });
    return result._sum.pointsAwarded ?? 0;
  }

  async createGameScoreSubmission(input: {
    gameId: string; userId: string; score: number; pointsAwarded: number; sessionId: string; playDurationMs: number; now: Date;
  }) {
    await this.tx.gameScoreSubmission.create({
      data: {
        gameId: input.gameId,
        userId: input.userId,
        score: input.score,
        pointsAwarded: input.pointsAwarded,
        clientRoundId: input.sessionId,
        playDurationMs: input.playDurationMs,
        submissionSource: 'server_session',
        sessionId: input.sessionId,
        submittedAt: input.now,
      },
    });
  }

  async findRecentListeningSession(input: { userId: string; contentType: string; contentId: string | null; since: Date }) {
    const row = await this.tx.listeningSession.findFirst({
      where: { userId: input.userId, contentType: input.contentType, contentId: input.contentId, lastHeartbeatAt: { gt: input.since } },
      orderBy: { lastHeartbeatAt: 'desc' },
    });
    return row ? toListeningSessionRow(row) : null;
  }

  async createListeningSession(input: { userId: string; contentType: string; contentId: string | null; contentTitle: string | null; now: Date }) {
    const row = await this.tx.listeningSession.create({
      data: {
        userId: input.userId,
        contentType: input.contentType,
        contentId: input.contentId,
        contentTitle: input.contentTitle,
        listenedSeconds: 0,
        pointsAwarded: 0,
        startedAt: input.now,
        lastHeartbeatAt: input.now,
      },
    });
    return toListeningSessionRow(row);
  }

  async updateListeningSession(input: { id: string; listenedSeconds: number; pointsAwarded: number; contentTitle: string | null; now: Date }) {
    const row = await this.tx.listeningSession.update({
      where: { id: input.id },
      data: {
        listenedSeconds: input.listenedSeconds,
        pointsAwarded: input.pointsAwarded,
        lastHeartbeatAt: input.now,
        // COALESCE($4, content_title): a missing title keeps the stored one.
        ...(input.contentTitle !== null ? { contentTitle: input.contentTitle } : {}),
      },
    });
    return toListeningSessionRow(row);
  }

  async awardPoints(input: {
    userId: string; amount: number; category: LedgerCategory; sourceType: string; sourceId: string | null;
    metadata: Record<string, unknown>; yearMonth: string; now: Date;
  }) {
    const column = categoryColumn[input.category];
    await this.tx.userPoints.upsert({
      where: { userId: input.userId },
      create: {
        userId: input.userId,
        lifetimePoints: input.amount,
        spendablePoints: input.amount,
        monthlyPoints: input.amount,
        [column]: input.amount,
        updatedAt: input.now,
      },
      update: {
        lifetimePoints: { increment: input.amount },
        spendablePoints: { increment: input.amount },
        monthlyPoints: { increment: input.amount },
        [column]: { increment: input.amount },
        updatedAt: input.now,
      },
    });
    await this.tx.pointsLedgerEntry.create({
      data: {
        userId: input.userId,
        amount: input.amount,
        category: input.category,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        metadata: input.metadata as Prisma.InputJsonObject,
        createdAt: input.now,
      },
    });
    // `rank_score = COALESCE(rank_score, 0) + amount` for registered users only.
    await this.tx.user.updateMany({
      where: { id: input.userId, isGuest: false, rankScore: null },
      data: { rankScore: input.amount, updatedAt: input.now },
    });
    await this.tx.user.updateMany({
      where: { id: input.userId, isGuest: false, rankScore: { not: null } },
      data: { rankScore: { increment: input.amount }, updatedAt: input.now },
    });
    await this.tx.userMonthlyRankScore.upsert({
      where: { userId_yearMonth: { userId: input.userId, yearMonth: input.yearMonth } },
      create: { userId: input.userId, yearMonth: input.yearMonth, score: input.amount, updatedAt: input.now },
      update: { score: { increment: input.amount }, updatedAt: input.now },
    });
  }
}

export class PrismaGamificationRepository implements GamificationRepository {
  constructor(private readonly client: PrismaClient) {}

  async getProfile(userId: string) {
    const user = await this.client.user.findUnique({
      where: { id: userId },
      select: { id: true, displayName: true, avatarUrl: true, isGuest: true, points: { select: pointsSelect } },
    });
    if (!user) return null;
    return {
      user: { id: user.id, display_name: user.displayName, avatar_url: user.avatarUrl, is_guest: user.isGuest },
      points: user.points ? toPointsRow(user.points) : null,
    };
  }

  async getPoints(userId: string) {
    const row = await this.client.userPoints.findUnique({ where: { userId }, select: pointsSelect });
    return row ? toPointsRow(row) : null;
  }

  async listActiveEventSummaries(limit: number) {
    const rows = await this.client.appEvent.findMany({
      where: { isActive: true },
      select: eventSummarySelect,
      orderBy: { startsAt: { sort: 'asc', nulls: 'last' } },
      take: limit,
    });
    return rows.map(toEventSummaryRow);
  }

  async listActiveEvents() {
    const rows = await this.client.appEvent.findMany({
      where: { isActive: true },
      select: { ...eventSummarySelect, metadata: true },
      orderBy: { startsAt: { sort: 'asc', nulls: 'last' } },
    });
    return rows.map((row) => ({ ...toEventSummaryRow(row), metadata: row.metadata }));
  }

  async listActiveGames(limit?: number) {
    const rows = await this.client.arcadeGame.findMany({
      where: { isActive: true },
      select: { id: true, slug: true, title: true, description: true, pointRate: true, dailyPointLimit: true, metadata: true },
      orderBy: { title: 'asc' },
      ...(limit === undefined ? {} : { take: limit }),
    });
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      description: row.description,
      point_rate: decimalToLegacyString(row.pointRate),
      daily_point_limit: row.dailyPointLimit,
      metadata: row.metadata,
    }));
  }

  async listActiveMarketItemSummaries(limit: number) {
    const rows = await this.client.marketItem.findMany({
      where: { isActive: true },
      select: marketSummarySelect,
      orderBy: [{ costPoints: 'asc' }, { title: 'asc' }],
      take: limit,
    });
    return rows.map(toMarketSummaryRow);
  }

  async listActiveMarketItems() {
    const rows = await this.client.marketItem.findMany({
      where: { isActive: true },
      select: { ...marketSummarySelect, metadata: true },
      orderBy: [{ costPoints: 'asc' }, { title: 'asc' }],
    });
    return rows.map((row) => ({ ...toMarketSummaryRow(row), metadata: row.metadata }));
  }

  async upsertEventRegistration(userId: string, eventId: string) {
    const row = await this.client.eventRegistration.upsert({
      where: { userId_eventId: { userId, eventId } },
      create: { userId, eventId, status: 'registered' },
      update: { status: 'registered' },
    });
    return {
      id: row.id,
      user_id: row.userId,
      event_id: row.eventId,
      status: row.status,
      ticket_code: row.ticketCode,
      checked_in_at: row.checkedInAt,
      metadata: row.metadata,
      created_at: row.createdAt,
    };
  }

  async listTickets(userId: string) {
    const rows = await this.client.eventRegistration.findMany({
      where: { userId },
      select: {
        id: true, status: true, ticketCode: true, checkedInAt: true, createdAt: true,
        event: { select: { id: true, title: true, startsAt: true, endsAt: true, location: true, imageUrl: true } },
      },
      orderBy: { event: { startsAt: { sort: 'asc', nulls: 'last' } } },
    });
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      ticket_code: row.ticketCode,
      checked_in_at: row.checkedInAt,
      created_at: row.createdAt,
      event_id: row.event.id,
      title: row.event.title,
      starts_at: row.event.startsAt,
      ends_at: row.event.endsAt,
      location: row.event.location,
      image_url: row.event.imageUrl,
    }));
  }

  async findIssuableQrReward(rewardId: string, now: Date) {
    return this.client.qrReward.findFirst({
      where: {
        id: rewardId,
        isActive: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        ],
      },
      select: { id: true, endsAt: true },
    });
  }

  // Legacy serialized these writes with advisory locks and row locks. Serializable isolation gives the
  // same all-or-nothing outcome; a transaction that loses a race (P2034) is re-run against fresh state.
  async runInTransaction<T>(work: (tx: GamificationTransaction) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.client.$transaction(
          (tx) => work(new PrismaGamificationTransaction(tx)),
          { isolationLevel: 'Serializable' },
        );
      } catch (error) {
        const code = errorCode(error);
        if (code === 'P2034' && attempt < MAX_TRANSACTION_ATTEMPTS) continue;
        if (code === 'P2002') throw new UniqueConstraintViolation({ cause: error });
        throw error;
      }
    }
  }
}
