export type LeaderboardPeriod = 'total' | 'monthly';
export type LeaderboardCategory = 'total' | 'listening' | 'events' | 'games' | 'social' | 'jukebox';

export interface LeaderboardQuery {
  period: LeaderboardPeriod;
  category: LeaderboardCategory;
  /** Istanbul calendar month (`YYYY-MM`) used for monthly rank scores. */
  yearMonth: string;
  /** UTC bounds of that month, used for points ledger entries. */
  monthStart: Date;
  monthEnd: Date;
  limit: number;
}

export interface LeaderboardEntry {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  score: number;
  totalRankScore: number;
  monthlyRankScore: number;
  totalSongsAdded: number;
}

export interface PublicUsersRepository {
  listLeaderboard(query: LeaderboardQuery): Promise<LeaderboardEntry[]>;
}
