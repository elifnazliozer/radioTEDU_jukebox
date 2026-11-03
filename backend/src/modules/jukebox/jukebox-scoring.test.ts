import { describe, expect, it } from 'vitest';
import {
  MEMBER_SONG_QUOTA_LIMIT, buildQueueVoteSkipDecision, canUseDailySupervote, getIstanbulDayKey, getIstanbulStartOfDay,
  getIstanbulYearMonth, getMemberSongQuotaBlock, getRequesterRankDelta, getSongScoreDelta, getStoredVoteValue,
  nextMemberSongQuotaWindow, normalizeVoteKind, resolveFinalQueueVoteKind,
} from './jukebox-scoring.js';

const HOUR = 60 * 60 * 1000;

describe('jukebox vote scoring (legacy contract)', () => {
  it('normalizes stored vote values, including the historical supervote value 4', () => {
    expect([1, -1, 3, 4, 0, null].map(normalizeVoteKind)).toEqual(['upvote', 'downvote', 'supervote', 'supervote', 'none', 'none']);
    expect(getStoredVoteValue('supervote')).toBe(3);
  });

  it('computes song and requester rank deltas for vote transitions', () => {
    expect(getSongScoreDelta(3, 'none')).toBe(-3);
    expect(getRequesterRankDelta(3, 'none')).toBe(-2);
    expect(getSongScoreDelta(1, 'downvote')).toBe(-2);
    expect(getRequesterRankDelta(1, 'downvote')).toBe(-2);
    expect(getSongScoreDelta(-1, 'supervote')).toBe(4);
    expect(getRequesterRankDelta(-1, 'supervote')).toBe(3);
  });

  it('toggles a repeated vote off and lets a supervote override any previous vote', () => {
    expect(resolveFinalQueueVoteKind({ previousVote: 0, requestedVote: 1 })).toBe('upvote');
    expect(resolveFinalQueueVoteKind({ previousVote: 1, requestedVote: 1 })).toBe('none');
    expect(resolveFinalQueueVoteKind({ previousVote: 1, requestedVote: -1 })).toBe('downvote');
    expect(resolveFinalQueueVoteKind({ previousVote: -1, isSuper: true })).toBe('supervote');
    expect(resolveFinalQueueVoteKind({ previousVote: 3, requestedVote: 'supervote' })).toBe('none');
  });

  it('skips at a score of -5: playing items are skipped, pending items rejected', () => {
    expect(buildQueueVoteSkipDecision({ status: 'pending', songScore: -4 })).toBeNull();
    expect(buildQueueVoteSkipDecision({ status: 'pending', songScore: -5 })).toEqual({ skipped: true, clearCurrentSong: false, emitSongRejected: true, emitSongSkipped: false });
    expect(buildQueueVoteSkipDecision({ status: 'playing', songScore: -6 })).toEqual({ skipped: true, clearCurrentSong: true, emitSongRejected: false, emitSongSkipped: true });
  });

  it('allows one member supervote per Istanbul day and blocks guests', () => {
    expect(canUseDailySupervote({ isGuest: true })).toEqual({ allowed: false, reason: 'guest' });
    expect(canUseDailySupervote({ isGuest: false, lastSuperVoteAt: new Date('2026-04-03T21:30:00.000Z'), now: new Date('2026-04-04T10:00:00.000Z') })).toEqual({ allowed: false, reason: 'cooldown' });
    expect(canUseDailySupervote({ isGuest: false, lastSuperVoteAt: new Date('2026-04-03T20:30:00.000Z'), now: new Date('2026-04-04T10:00:00.000Z') })).toEqual({ allowed: true });
  });

  it('derives Istanbul day, month and midnight from UTC timestamps', () => {
    expect(getIstanbulDayKey(new Date('2026-12-31T21:30:00.000Z'))).toBe('2027-01-01');
    expect(getIstanbulYearMonth(new Date('2026-12-31T21:30:00.000Z'))).toBe('2027-01');
    expect(getIstanbulStartOfDay(new Date('2026-04-04T10:00:00.000Z')).toISOString()).toBe('2026-04-03T21:00:00.000Z');
  });
});

describe('member 6-hour song quota', () => {
  const now = new Date('2026-10-26T12:00:00.000Z');

  it('allows members without a window and the fifth add inside a window', () => {
    expect(getMemberSongQuotaBlock(null, now)).toBeNull();
    expect(getMemberSongQuotaBlock({ windowStartedAt: new Date(now.getTime() - 2 * HOUR), songsAdded: MEMBER_SONG_QUOTA_LIMIT - 1 }, now)).toBeNull();
  });

  it('blocks the sixth add and reports when the window resets', () => {
    const windowStartedAt = new Date(now.getTime() - 2 * HOUR);
    expect(getMemberSongQuotaBlock({ windowStartedAt, songsAdded: MEMBER_SONG_QUOTA_LIMIT }, now)).toEqual({ resetsAt: new Date(windowStartedAt.getTime() + 6 * HOUR) });
  });

  it('gives all adds back once 6 hours have passed and restarts the window on the next add', () => {
    const expired = { windowStartedAt: new Date(now.getTime() - 6 * HOUR), songsAdded: MEMBER_SONG_QUOTA_LIMIT };
    expect(getMemberSongQuotaBlock(expired, now)).toBeNull();
    expect(nextMemberSongQuotaWindow(expired, now)).toEqual({ windowStartedAt: now, songsAdded: 1 });
    const open = { windowStartedAt: new Date(now.getTime() - HOUR), songsAdded: 2 };
    expect(nextMemberSongQuotaWindow(open, now)).toEqual({ windowStartedAt: open.windowStartedAt, songsAdded: 3 });
    expect(nextMemberSongQuotaWindow(null, now)).toEqual({ windowStartedAt: now, songsAdded: 1 });
  });
});
