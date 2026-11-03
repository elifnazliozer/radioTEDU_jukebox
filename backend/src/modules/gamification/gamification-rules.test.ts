import { describe, expect, it } from 'vitest';
import {
  buildSpendablePointUpdate,
  getDayKeyWindow,
  getGameAwardedPoints,
  getIstanbulDayKey,
  getIstanbulYearMonth,
  getListeningProgress,
  normalizeGamificationCategory,
  normalizeLedgerCategory,
  normalizeMarketItemKind,
} from './gamification-rules.js';

describe('gamification rules', () => {
  it('normalizes supported leaderboard and ledger categories', () => {
    expect(normalizeGamificationCategory('listening')).toBe('listening');
    expect(normalizeGamificationCategory('events')).toBe('events');
    expect(normalizeGamificationCategory('games')).toBe('games');
    expect(normalizeGamificationCategory('social')).toBe('social');
    expect(normalizeGamificationCategory('jukebox')).toBe('jukebox');
    expect(normalizeGamificationCategory('unknown')).toBe('total');
    expect(normalizeGamificationCategory(undefined)).toBe('total');
    expect(normalizeLedgerCategory('total')).toBe('social');
  });

  it('normalizes market item kinds for digital and physical rewards', () => {
    expect(normalizeMarketItemKind('badge')).toBe('badge');
    expect(normalizeMarketItemKind('digital')).toBe('digital');
    expect(normalizeMarketItemKind('physical')).toBe('physical');
    expect(normalizeMarketItemKind('coupon')).toBe('coupon');
    expect(normalizeMarketItemKind('invalid')).toBe('digital');
  });

  it('caps arcade game awards by configured daily point limit', () => {
    expect(getGameAwardedPoints({ score: 90, pointRate: 0.5, dailyLimit: 30 })).toBe(30);
    expect(getGameAwardedPoints({ score: 12, pointRate: 0.5, dailyLimit: 30 })).toBe(6);
    expect(getGameAwardedPoints({ score: -10, pointRate: 2, dailyLimit: 30 })).toBe(0);
  });

  it('builds a spendable point update without touching lifetime rank totals', () => {
    expect(buildSpendablePointUpdate(120, 45)).toEqual({ nextSpendablePoints: 75, canRedeem: true });
    expect(buildSpendablePointUpdate(20, 45)).toEqual({ nextSpendablePoints: 20, canRedeem: false });
  });

  it('uses the Istanbul calendar for day and month keys', () => {
    // 21:30 UTC on 31 Jan is already 1 Feb in Istanbul (UTC+3).
    const instant = new Date('2026-01-31T21:30:00.000Z');
    expect(getIstanbulDayKey(instant)).toBe('2026-02-01');
    expect(getIstanbulYearMonth(instant)).toBe('2026-02');
    expect(getDayKeyWindow('2026-02-01')).toEqual({
      from: new Date('2026-01-31T21:00:00.000Z'),
      to: new Date('2026-02-01T21:00:00.000Z'),
    });
  });

  it('keeps a round played just after Istanbul midnight inside that day window', () => {
    // 22:00 UTC is 01:00 Istanbul; the round must count towards the same day's cap.
    const playedAt = new Date('2026-01-31T22:00:00.000Z');
    const { from, to } = getDayKeyWindow(getIstanbulDayKey(playedAt));
    expect(playedAt >= from && playedAt < to).toBe(true);
    const beforeMidnight = new Date('2026-01-31T20:59:59.000Z');
    expect(beforeMidnight >= from).toBe(false);
  });

  it('credits at most one minute per listening heartbeat and one point per five minutes', () => {
    const now = new Date('2026-04-01T10:05:00.000Z');
    expect(getListeningProgress({ previousSeconds: 0, previousPoints: 0, lastHeartbeatAt: new Date('2026-04-01T10:00:00.000Z'), now }))
      .toEqual({ elapsedSeconds: 60, listenedSeconds: 60, totalPoints: 0, pointsAwarded: 0 });
    expect(getListeningProgress({ previousSeconds: 280, previousPoints: 0, lastHeartbeatAt: new Date('2026-04-01T10:04:30.000Z'), now }))
      .toEqual({ elapsedSeconds: 30, listenedSeconds: 310, totalPoints: 1, pointsAwarded: 1 });
    expect(getListeningProgress({ previousSeconds: 10, previousPoints: 0, lastHeartbeatAt: new Date('2026-04-01T10:06:00.000Z'), now }))
      .toEqual({ elapsedSeconds: 0, listenedSeconds: 10, totalPoints: 0, pointsAwarded: 0 });
  });
});
