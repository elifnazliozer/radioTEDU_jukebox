import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../../generated/prisma/client.js';
import { PrismaPublicUsersRepository } from './infra/prisma-public-users.repository.js';
import type { PublicUsersRepository } from './ports/users.repository.js';
import type { UserProfileRepository } from './ports/user-profile.repository.js';
import { UsersProfileService } from './users-profile.service.js';
import { profilePayloadSchema } from './users.schema.js';
import { UsersService } from './users.service.js';

const clock = { now: () => new Date('2026-04-04T07:00:00.000Z') };
const identity = { findById: vi.fn() };

function leaderboardFixture() {
  const publicUsers: PublicUsersRepository = {
    listLeaderboard: vi.fn().mockResolvedValue([
      { id: 'user-1', displayName: 'Tuna', avatarUrl: null, score: 4, totalRankScore: 12, monthlyRankScore: 4, totalSongsAdded: 3 },
    ]),
  };
  return { publicUsers, service: new UsersService(identity, publicUsers, clock) };
}

describe('UsersService leaderboard', () => {
  it('returns the total leaderboard by default in the legacy row shape', async () => {
    const { publicUsers, service } = leaderboardFixture();
    const result = await service.getLeaderboard();

    expect(result).toEqual({
      leaderboard: [{ id: 'user-1', display_name: 'Tuna', avatar_url: null, score: 4, total_rank_score: 12, monthly_rank_score: 4, total_songs_added: 3 }],
      period: 'total',
      category: 'total',
    });
    expect(publicUsers.listLeaderboard).toHaveBeenCalledWith(expect.objectContaining({ period: 'total', category: 'total', yearMonth: '2026-04', limit: 50 }));
  });

  it('passes monthly and category views through with the Istanbul month bounds', async () => {
    const { publicUsers, service } = leaderboardFixture();
    const result = await service.getLeaderboard({ period: 'monthly', category: 'games' });

    expect(result.period).toBe('monthly');
    expect(result.category).toBe('games');
    expect(publicUsers.listLeaderboard).toHaveBeenCalledWith(expect.objectContaining({
      monthStart: new Date('2026-03-31T21:00:00.000Z'),
      monthEnd: new Date('2026-04-30T21:00:00.000Z'),
    }));
  });

  it('falls back to the total view for unknown values instead of failing', async () => {
    const { service } = leaderboardFixture();
    const result = await service.getLeaderboard({ period: 'weekly', category: ['games'] });
    expect(result).toEqual(expect.objectContaining({ period: 'total', category: 'total' }));
  });
});

describe('PrismaPublicUsersRepository monthly category ranking', () => {
  it('orders ledger sums, then zero-score users, then negative sums', async () => {
    const users = {
      a: { id: 'a', displayName: 'Ada', avatarUrl: null, rankScore: 1, totalSongsAdded: 0 },
      b: { id: 'b', displayName: 'Bora', avatarUrl: null, rankScore: 9, totalSongsAdded: 2 },
      c: { id: 'c', displayName: 'Cem', avatarUrl: null, rankScore: 5, totalSongsAdded: 1 },
      d: { id: 'd', displayName: 'Deniz', avatarUrl: null, rankScore: 0, totalSongsAdded: 0 },
    };
    const client = {
      pointsLedgerEntry: { groupBy: vi.fn().mockResolvedValue([
        { userId: 'a', _sum: { amount: 10 } },
        { userId: 'b', _sum: { amount: 10 } },
        { userId: 'd', _sum: { amount: -3 } },
        { userId: 'x', _sum: { amount: 0 } },
      ]) },
      user: { findMany: vi.fn(async (args: { where: { id?: { in?: string[] } } }) => (
        args.where.id?.in ? args.where.id.in.flatMap((id) => (id in users ? [users[id as keyof typeof users]] : [])) : [users.c]
      )) },
      userMonthlyRankScore: { findMany: vi.fn().mockResolvedValue([{ userId: 'b', score: 6 }]) },
    } as unknown as PrismaClient;

    const rows = await new PrismaPublicUsersRepository(client).listLeaderboard({
      period: 'monthly', category: 'games', yearMonth: '2026-04',
      monthStart: new Date('2026-03-31T21:00:00.000Z'), monthEnd: new Date('2026-04-30T21:00:00.000Z'), limit: 50,
    });

    expect(rows.map((row) => [row.id, row.score])).toEqual([['b', 10], ['a', 10], ['c', 0], ['d', -3]]);
    expect(rows[0]).toEqual(expect.objectContaining({ totalRankScore: 9, monthlyRankScore: 6, totalSongsAdded: 2 }));
    expect(vi.mocked(client.user.findMany).mock.calls[1]?.[0]).toEqual(expect.objectContaining({
      where: { AND: [expect.anything(), { id: { notIn: ['a', 'b', 'd'] } }] },
    }));
  });
});

describe('UsersProfileService', () => {
  it('returns the active badges with the profile', async () => {
    const badges = [{ id: 'badge-1', slug: 'first-song', title: 'First song', description: null, icon: null, category: 'jukebox', awarded_at: new Date() }];
    const profiles = {
      getProfile: vi.fn().mockResolvedValue({ user: { id: 'user-1', displayName: 'Tuna', avatarUrl: null }, profile: null }),
      listBadges: vi.fn().mockResolvedValue(badges),
    } as unknown as UserProfileRepository;
    const service = new UsersProfileService(profiles, identity, {} as never, { generate: () => 'id' });

    const result = await service.getMyProfile('user-1');
    expect(result.badges).toBe(badges);
    expect(result.profile).toEqual(expect.objectContaining({ user_id: 'user-1', display_name: 'Tuna', theme_key: null }));
  });

  it('accepts a blank id to clear a favourite but rejects a non-UUID id', () => {
    expect(profilePayloadSchema.safeParse({ favorite_podcast_id: '' }).success).toBe(true);
    expect(profilePayloadSchema.safeParse({ featured_badge_id: 'not-a-uuid' }).success).toBe(false);
  });
});
