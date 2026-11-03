// Pure jukebox scoring, supervote and quota rules shared by the service and the Prisma adapter.

export type JukeboxVoteKind = 'none' | 'upvote' | 'downvote' | 'supervote';

const ISTANBUL_TIME_ZONE = 'Europe/Istanbul';
const SONG_SCORE_BY_VOTE: Record<JukeboxVoteKind, number> = { none: 0, upvote: 1, downvote: -1, supervote: 3 };
const REQUESTER_RANK_BY_VOTE: Record<JukeboxVoteKind, number> = { none: 0, upvote: 1, downvote: -1, supervote: 2 };
const STORED_VALUE_BY_VOTE: Record<JukeboxVoteKind, number> = { none: 0, upvote: 1, downvote: -1, supervote: 3 };

export const QUEUE_SKIP_SCORE_THRESHOLD = -5;
export const QUEUE_ADD_RANK_BONUS = 2;
export const MEMBER_SONG_QUOTA_LIMIT = 5;
export const MEMBER_SONG_QUOTA_WINDOW_MS = 6 * 60 * 60 * 1000;
export const MEMBER_SONG_QUOTA_MESSAGE = '6 saatlik 5 şarkı ekleme hakkınız dolmuştur';

export function normalizeVoteKind(value: unknown): JukeboxVoteKind {
  if (value === 1 || value === 'upvote') return 'upvote';
  if (value === -1 || value === 'downvote') return 'downvote';
  // Value 4 is a historical supervote encoding.
  if (value === 3 || value === 4 || value === 'supervote') return 'supervote';
  return 'none';
}

export function getStoredVoteValue(vote: unknown) {
  return STORED_VALUE_BY_VOTE[normalizeVoteKind(vote)];
}

export function getSongScoreDelta(previousVote: unknown, nextVote: unknown) {
  return SONG_SCORE_BY_VOTE[normalizeVoteKind(nextVote)] - SONG_SCORE_BY_VOTE[normalizeVoteKind(previousVote)];
}

export function getRequesterRankDelta(previousVote: unknown, nextVote: unknown) {
  return REQUESTER_RANK_BY_VOTE[normalizeVoteKind(nextVote)] - REQUESTER_RANK_BY_VOTE[normalizeVoteKind(previousVote)];
}

/** A supervote always wins; repeating the previous vote clears it; anything else replaces it. */
export function resolveFinalQueueVoteKind(params: { previousVote: unknown; requestedVote?: unknown; isSuper?: boolean }): JukeboxVoteKind {
  if (params.isSuper) return 'supervote';
  const requested = normalizeVoteKind(params.requestedVote);
  if (requested === 'none' || normalizeVoteKind(params.previousVote) === requested) return 'none';
  return requested;
}

/** Playing items that cross the threshold are skipped on the kiosk; pending ones are rejected. */
export function buildQueueVoteSkipDecision(params: { status?: string | null; songScore: number }) {
  if (params.songScore > QUEUE_SKIP_SCORE_THRESHOLD) return null;
  const isPlaying = params.status === 'playing';
  return { skipped: true as const, clearCurrentSong: isPlaying, emitSongRejected: !isPlaying, emitSongSkipped: isPlaying };
}

function istanbulDateParts(input: Date) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: ISTANBUL_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(input);
  const part = (type: string, fallback: string) => parts.find((item) => item.type === type)?.value ?? fallback;
  return { year: part('year', '0000'), month: part('month', '01'), day: part('day', '01') };
}

export function getIstanbulDayKey(input: Date = new Date()) {
  const { year, month, day } = istanbulDateParts(input);
  return `${year}-${month}-${day}`;
}

export function getIstanbulYearMonth(input: Date = new Date()) {
  const { year, month } = istanbulDateParts(input);
  return `${year}-${month}`;
}

/** Istanbul has no DST since 2016, so midnight is a fixed UTC+3 offset. */
export function getIstanbulStartOfDay(input: Date = new Date()) {
  return new Date(`${getIstanbulDayKey(input)}T00:00:00+03:00`);
}

export function canUseDailySupervote(params: { isGuest: boolean; lastSuperVoteAt?: Date | null; now?: Date }) {
  if (params.isGuest) return { allowed: false as const, reason: 'guest' as const };
  if (!params.lastSuperVoteAt) return { allowed: true as const };
  if (getIstanbulDayKey(params.lastSuperVoteAt) === getIstanbulDayKey(params.now ?? new Date())) return { allowed: false as const, reason: 'cooldown' as const };
  return { allowed: true as const };
}

export interface MemberSongQuotaWindowState { windowStartedAt: Date; songsAdded: number }

/**
 * Members get 5 song adds per 6-hour window across all kiosks. The window opens with the first add and
 * all slots come back together when it ends. Returns when the window resets if the member is out of adds.
 */
export function getMemberSongQuotaBlock(window: MemberSongQuotaWindowState | null, now: Date): { resetsAt: Date } | null {
  if (!window) return null;
  const resetsAt = new Date(window.windowStartedAt.getTime() + MEMBER_SONG_QUOTA_WINDOW_MS);
  if (resetsAt.getTime() <= now.getTime()) return null;
  return window.songsAdded >= MEMBER_SONG_QUOTA_LIMIT ? { resetsAt } : null;
}

/** The window state after one more add, opening a new window when the previous one has ended. */
export function nextMemberSongQuotaWindow(window: MemberSongQuotaWindowState | null, now: Date): MemberSongQuotaWindowState {
  if (!window || window.windowStartedAt.getTime() <= now.getTime() - MEMBER_SONG_QUOTA_WINDOW_MS) return { windowStartedAt: now, songsAdded: 1 };
  return { windowStartedAt: window.windowStartedAt, songsAdded: window.songsAdded + 1 };
}
