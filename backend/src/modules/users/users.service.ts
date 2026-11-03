import type { Clock } from '../../core/ports/clock.port.js';
import type { IdentityUserRecord } from '../identity/ports/user.repository.js';
import { getIstanbulMonthRange, getIstanbulYearMonth } from '../identity/istanbul-calendar.js';
import type { LeaderboardCategory, LeaderboardPeriod, PublicUsersRepository } from './ports/users.repository.js';

export interface UserReader {
  findById(userId: string): Promise<IdentityUserRecord>;
}

const LEADERBOARD_LIMIT = 50;
const POINT_CATEGORIES: readonly LeaderboardCategory[] = ['listening', 'events', 'games', 'social', 'jukebox'];

// Unknown values fall back to the total view instead of failing, as in the legacy route;
// the mobile car bridge still sends `limit`, which the legacy API also ignored.
export function normalizeLeaderboardPeriod(period: unknown): LeaderboardPeriod {
  return period === 'monthly' ? 'monthly' : 'total';
}

export function normalizeLeaderboardCategory(category: unknown): LeaderboardCategory {
  return POINT_CATEGORIES.includes(category as LeaderboardCategory) ? category as LeaderboardCategory : 'total';
}

export class UsersService {
  constructor(private readonly users: UserReader, private readonly publicUsers: PublicUsersRepository, private readonly clock: Clock) {}

  getCurrentUser(userId: string) {
    return this.users.findById(userId);
  }

  async getLeaderboard(input: { period?: unknown; category?: unknown } = {}) {
    const period = normalizeLeaderboardPeriod(input.period);
    const category = normalizeLeaderboardCategory(input.category);
    const yearMonth = getIstanbulYearMonth(this.clock.now());
    const { start, end } = getIstanbulMonthRange(yearMonth);
    const leaderboard = await this.publicUsers.listLeaderboard({ period, category, yearMonth, monthStart: start, monthEnd: end, limit: LEADERBOARD_LIMIT });
    return {
      leaderboard: leaderboard.map((user) => ({
        id: user.id,
        display_name: user.displayName,
        avatar_url: user.avatarUrl,
        score: user.score,
        total_rank_score: user.totalRankScore,
        monthly_rank_score: user.monthlyRankScore,
        total_songs_added: user.totalSongsAdded,
      })),
      period,
      category,
    };
  }
}
