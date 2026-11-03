// Monthly rank scores and point periods are keyed by the Istanbul calendar month,
// matching `getIstanbulYearMonth` in the legacy `services/jukeboxScoring.ts`.
const ISTANBUL_TIME_ZONE = 'Europe/Istanbul';
// Türkiye has stayed on UTC+3 all year since 2016, so month bounds use a fixed offset.
const ISTANBUL_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

export function getIstanbulYearMonth(input: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: ISTANBUL_TIME_ZONE, year: 'numeric', month: '2-digit' }).formatToParts(input);
  const year = parts.find((part) => part.type === 'year')?.value ?? '1970';
  const month = parts.find((part) => part.type === 'month')?.value ?? '01';
  return `${year}-${month}`;
}

/** UTC instants bounding an Istanbul calendar month (`YYYY-MM`), end exclusive. */
export function getIstanbulMonthRange(yearMonth: string) {
  const [year, month] = yearMonth.split('-').map(Number) as [number, number];
  return {
    start: new Date(Date.UTC(year, month - 1, 1) - ISTANBUL_UTC_OFFSET_MS),
    end: new Date(Date.UTC(year, month, 1) - ISTANBUL_UTC_OFFSET_MS),
  };
}
