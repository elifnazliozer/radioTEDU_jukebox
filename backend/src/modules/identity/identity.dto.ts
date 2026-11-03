import type { IdentityUserRecord } from './ports/user.repository.js';

export interface IdentityUserDto {
  id: string;
  email: string;
  display_name: string;
  role: string;
  is_guest: boolean;
  avatar_url: string | null;
  rank_score: number;
  total_songs_added: number;
  total_upvotes_received: number;
  last_super_vote_at: string | null;
  preferred_language: string | null;
}

export function toIdentityUserDto(user: IdentityUserRecord): IdentityUserDto {
  return {
    id: user.id,
    email: user.email,
    display_name: user.displayName,
    role: user.role,
    is_guest: user.isGuest,
    avatar_url: user.avatarUrl,
    rank_score: user.rankScore,
    total_songs_added: user.totalSongsAdded,
    total_upvotes_received: user.totalUpvotesReceived,
    last_super_vote_at: user.lastSuperVoteAt?.toISOString() ?? null,
    preferred_language: user.preferredLanguage,
  };
}

/** Flat `GET /auth/me` shape (legacy `mapCurrentUserProfile`); clients read `data` as the user. */
export function toCurrentUserProfileDto(user: IdentityUserRecord, monthlyRankScore: number) {
  return {
    id: user.id,
    email: user.email,
    display_name: user.displayName,
    avatar_url: user.avatarUrl,
    is_guest: user.isGuest,
    rank_score: user.rankScore,
    monthly_rank_score: monthlyRankScore,
    total_songs_added: user.totalSongsAdded,
    // Not in the legacy payload (mobile then showed 0 after a reload); additive.
    total_upvotes_received: user.totalUpvotesReceived,
    role: user.role,
    last_super_vote_at: user.lastSuperVoteAt?.toISOString() ?? null,
    // Legacy `/auth/me` never selected the column, so it always answered null; kept as-is.
    preferred_language: null,
  };
}
