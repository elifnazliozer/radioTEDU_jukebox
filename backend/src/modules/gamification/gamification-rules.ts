// Pure gamification rules ported from the legacy `services/gamification.ts` and
// the Istanbul calendar helpers of `services/jukeboxScoring.ts`.

export type GamificationCategory = 'total' | 'listening' | 'events' | 'games' | 'social' | 'jukebox';
export type LedgerCategory = Exclude<GamificationCategory, 'total'>;
export type MarketItemKind = 'digital' | 'physical' | 'coupon' | 'badge';

const LEDGER_CATEGORIES: LedgerCategory[] = ['listening', 'events', 'games', 'social', 'jukebox'];
const MARKET_ITEM_KINDS: MarketItemKind[] = ['digital', 'physical', 'coupon', 'badge'];
const ISTANBUL_TIME_ZONE = 'Europe/Istanbul';

export const GAME_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
export const GAME_SESSION_MIN_ELAPSED_MS = 1_000;
export const GAME_SESSION_MAX_ELAPSED_MS = 7_200_000;
export const LISTENING_SESSION_IDLE_MS = 10 * 60 * 1000;
export const LISTENING_MAX_HEARTBEAT_SECONDS = 60;
export const LISTENING_SECONDS_PER_POINT = 300;
export const QR_TOKEN_TTL_SECONDS = 15 * 60;

export function normalizeGamificationCategory(value: unknown): GamificationCategory {
  return LEDGER_CATEGORIES.includes(value as LedgerCategory) ? value as LedgerCategory : 'total';
}

export function normalizeLedgerCategory(value: unknown): LedgerCategory {
  const category = normalizeGamificationCategory(value);
  return category === 'total' ? 'social' : category;
}

export function normalizeMarketItemKind(value: unknown): MarketItemKind {
  return MARKET_ITEM_KINDS.includes(value as MarketItemKind) ? value as MarketItemKind : 'digital';
}

export function getGameAwardedPoints(params: { score: number; pointRate: number; dailyLimit: number }) {
  const score = Number.isFinite(params.score) ? params.score : 0;
  const pointRate = Number.isFinite(params.pointRate) ? params.pointRate : 0;
  const dailyLimit = Number.isFinite(params.dailyLimit) ? params.dailyLimit : 0;
  const calculated = Math.floor(score * pointRate);
  return Math.max(0, Math.min(calculated, dailyLimit));
}

export function buildSpendablePointUpdate(spendablePoints: number, cost: number) {
  const normalizedSpendable = Math.max(0, Math.floor(spendablePoints));
  const normalizedCost = Math.max(0, Math.floor(cost));
  const canRedeem = normalizedSpendable >= normalizedCost;
  return {
    nextSpendablePoints: canRedeem ? normalizedSpendable - normalizedCost : normalizedSpendable,
    canRedeem,
  };
}

function istanbulDateParts(input: Date) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: ISTANBUL_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(input);
  return {
    year: parts.find((part) => part.type === 'year')?.value ?? '0000',
    month: parts.find((part) => part.type === 'month')?.value ?? '01',
    day: parts.find((part) => part.type === 'day')?.value ?? '01',
  };
}

export function getIstanbulDayKey(input: Date) {
  const { year, month, day } = istanbulDateParts(input);
  return `${year}-${month}-${day}`;
}

export function getIstanbulYearMonth(input: Date) {
  const { year, month } = istanbulDateParts(input);
  return `${year}-${month}`;
}

// The Istanbul calendar day as a real instant window. `submitted_at` is written as UTC, so a
// UTC-midnight window would miss rounds played 00:00–03:00 Istanbul time and reset the daily
// cap every night. Türkiye has been on a fixed UTC+3 offset since 2016.
export function getDayKeyWindow(dayKey: string) {
  const from = new Date(`${dayKey}T00:00:00.000+03:00`);
  return { from, to: new Date(from.getTime() + 24 * 60 * 60 * 1000) };
}

export function getListeningProgress(input: { previousSeconds: number; previousPoints: number; lastHeartbeatAt: Date | null; now: Date }) {
  const elapsedMs = input.lastHeartbeatAt ? input.now.getTime() - input.lastHeartbeatAt.getTime() : 0;
  const elapsedSeconds = Math.min(LISTENING_MAX_HEARTBEAT_SECONDS, Math.max(0, Math.floor(elapsedMs / 1000)));
  const listenedSeconds = input.previousSeconds + elapsedSeconds;
  const totalPoints = Math.floor(listenedSeconds / LISTENING_SECONDS_PER_POINT);
  return { elapsedSeconds, listenedSeconds, totalPoints, pointsAwarded: Math.max(0, totalPoints - input.previousPoints) };
}
