import type { Prisma, PrismaClient } from '../../../../generated/prisma/client.js';
import type { LeaderboardEntry, LeaderboardQuery, PublicUsersRepository } from '../ports/users.repository.js';

type PointsCategory = Exclude<LeaderboardQuery['category'], 'total'>;

const POINTS_FIELDS = {
  listening: 'listeningPoints',
  events: 'eventsPoints',
  games: 'gamesPoints',
  social: 'socialPoints',
  jukebox: 'jukeboxPoints',
} as const satisfies Record<PointsCategory, keyof Prisma.UserPointsWhereInput>;

const ELIGIBLE_USER = { isGuest: false, role: { not: 'admin' } } satisfies Prisma.UserWhereInput;
const USER_SELECT = { id: true, displayName: true, avatarUrl: true, rankScore: true, totalSongsAdded: true } as const;

type LeaderboardUser = { id: string; displayName: string; avatarUrl: string | null; rankScore: number | null; totalSongsAdded: number | null };
type ScoredUser = { user: LeaderboardUser; score: number };

function compareScoredUsers(a: ScoredUser, b: ScoredUser) {
  return b.score - a.score
    || (b.user.rankScore ?? 0) - (a.user.rankScore ?? 0)
    || a.user.displayName.localeCompare(b.user.displayName);
}

/**
 * Prisma version of the legacy `buildLeaderboardQueryConfig` SQL. A user without a
 * score row scores 0, so the ranking is assembled in three ordered segments
 * (score > 0, score = 0 or missing, score < 0) instead of one COALESCE ordering.
 */
export class PrismaPublicUsersRepository implements PublicUsersRepository {
  constructor(private readonly client: PrismaClient) {}

  async listLeaderboard(query: LeaderboardQuery): Promise<LeaderboardEntry[]> {
    const ranked = await this.rankUsers(query);
    const monthly = await this.client.userMonthlyRankScore.findMany({
      where: { yearMonth: query.yearMonth, userId: { in: ranked.map((entry) => entry.user.id) } },
      select: { userId: true, score: true },
    });
    const monthlyByUser = new Map(monthly.map((row) => [row.userId, row.score]));
    return ranked.map(({ user, score }) => ({
      id: user.id,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      score,
      totalRankScore: user.rankScore ?? 0,
      monthlyRankScore: monthlyByUser.get(user.id) ?? 0,
      totalSongsAdded: user.totalSongsAdded ?? 0,
    }));
  }

  private async rankUsers(query: LeaderboardQuery): Promise<ScoredUser[]> {
    if (query.category !== 'total') {
      return query.period === 'monthly'
        ? this.rankByMonthlyLedger(query.category, query)
        : this.rankByPointsBalance(query.category, query.limit);
    }
    if (query.period === 'monthly') return this.rankByMonthlyRankScore(query.yearMonth, query.limit);
    const users = await this.client.user.findMany({
      where: ELIGIBLE_USER,
      select: USER_SELECT,
      orderBy: [{ rankScore: 'desc' }, { displayName: 'asc' }],
      take: query.limit,
    });
    return users.map((user) => ({ user, score: user.rankScore ?? 0 }));
  }

  private async zeroScoreUsers(where: Prisma.UserWhereInput, take: number): Promise<ScoredUser[]> {
    if (take <= 0) return [];
    const users = await this.client.user.findMany({
      where: { AND: [ELIGIBLE_USER, where] },
      select: USER_SELECT,
      orderBy: [{ rankScore: 'desc' }, { displayName: 'asc' }],
      take,
    });
    return users.map((user) => ({ user, score: 0 }));
  }

  private async rankByMonthlyRankScore(yearMonth: string, limit: number) {
    const segment = async (score: Prisma.IntFilter, take: number) => {
      if (take <= 0) return [];
      const rows = await this.client.userMonthlyRankScore.findMany({
        where: { yearMonth, score, user: ELIGIBLE_USER },
        select: { score: true, user: { select: USER_SELECT } },
        orderBy: [{ score: 'desc' }, { user: { rankScore: 'desc' } }, { user: { displayName: 'asc' } }],
        take,
      });
      return rows.map((row) => ({ user: row.user, score: row.score }));
    };
    const positive = await segment({ gt: 0 }, limit);
    const zero = await this.zeroScoreUsers({ monthlyRankScores: { none: { yearMonth, score: { not: 0 } } } }, limit - positive.length);
    const negative = await segment({ lt: 0 }, limit - positive.length - zero.length);
    return [...positive, ...zero, ...negative];
  }

  private async rankByPointsBalance(category: PointsCategory, limit: number) {
    const field = POINTS_FIELDS[category];
    const segment = async (filter: Prisma.IntFilter, take: number) => {
      if (take <= 0) return [];
      const rows = await this.client.userPoints.findMany({
        where: { [field]: filter, user: ELIGIBLE_USER },
        select: { [field]: true, user: { select: USER_SELECT } },
        orderBy: [{ [field]: 'desc' }, { user: { rankScore: 'desc' } }, { user: { displayName: 'asc' } }],
        take,
      }) as unknown as Array<Record<typeof field, number> & { user: LeaderboardUser }>;
      return rows.map((row) => ({ user: row.user, score: row[field] }));
    };
    const positive = await segment({ gt: 0 }, limit);
    const zero = await this.zeroScoreUsers({ OR: [{ points: { is: null } }, { points: { is: { [field]: 0 } } }] }, limit - positive.length);
    const negative = await segment({ lt: 0 }, limit - positive.length - zero.length);
    return [...positive, ...zero, ...negative];
  }

  private async rankByMonthlyLedger(category: PointsCategory, query: LeaderboardQuery) {
    const sums = await this.client.pointsLedgerEntry.groupBy({
      by: ['userId'],
      where: { category, createdAt: { gte: query.monthStart, lt: query.monthEnd }, user: ELIGIBLE_USER },
      _sum: { amount: true },
    });
    const scores = new Map(sums.map((row) => [row.userId, row._sum.amount ?? 0]).filter(([, score]) => score !== 0) as Array<[string, number]>);
    const scoredUsers = scores.size
      ? await this.client.user.findMany({ where: { id: { in: [...scores.keys()] } }, select: USER_SELECT })
      : [];
    const ranked = scoredUsers.map((user) => ({ user, score: scores.get(user.id) ?? 0 })).sort(compareScoredUsers);
    const positive = ranked.filter((entry) => entry.score > 0).slice(0, query.limit);
    const zero = await this.zeroScoreUsers({ id: { notIn: [...scores.keys()] } }, query.limit - positive.length);
    const negative = ranked.filter((entry) => entry.score < 0).slice(0, query.limit - positive.length - zero.length);
    return [...positive, ...zero, ...negative];
  }
}
