import type { LyricsLookup, LyricsLookupOutcome, LyricsResult, LyricsStatusProvider } from '../ports/lyrics-provider.port.js';

const LYRICS_CACHE_TTL_MS = 60 * 60 * 1000;
const LYRICS_MISS_TTL_MS = 5 * 60 * 1000;
const LYRICS_CACHE_MAX_ENTRIES = 1000;
const LRCLIB_TIMEOUT_MS = 5000;

// Shared by every adapter instance (catalog moderation and the lyrics endpoint), like the legacy module cache.
const cache = new Map<string, { expiresAt: number; value: LyricsResult | null }>();
// Search prefetch and the now-playing view often ask for the same song at once.
const inflight = new Map<string, Promise<LyricsLookupOutcome>>();

type FetchLike = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

function readCache(key: string): LyricsResult | null | undefined {
  const cached = cache.get(key);
  if (!cached) return undefined;
  cache.delete(key);
  if (cached.expiresAt <= Date.now()) return undefined;
  cache.set(key, cached);
  return cached.value;
}

function writeCache(key: string, value: LyricsResult | null) {
  cache.delete(key);
  cache.set(key, { value, expiresAt: Date.now() + (value ? LYRICS_CACHE_TTL_MS : LYRICS_MISS_TTL_MS) });
  while (cache.size > LYRICS_CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value!);
}

export function parseLrc(value: string) {
  const rows: Array<{ time: number; text: string }> = [];
  for (const line of value.split('\n')) {
    const match = /^\[(\d{2}):(\d{2}(?:\.\d{1,3})?)\](.*)$/.exec(line.trim());
    if (!match) continue;
    const text = match[3]!.trim();
    if (text) rows.push({ time: Math.round((Number(match[1]) * 60 + Number(match[2])) * 100) / 100, text });
  }
  return rows.sort((a, b) => a.time - b.time);
}

export class LrclibLyricsAdapter implements LyricsStatusProvider {
  constructor(private readonly fetchFn: FetchLike = (url, init) => fetch(url, init)) {}

  async getLyrics(input: LyricsLookup) {
    return (await this.getLyricsWithStatus(input)).lyrics;
  }

  /** Like `getLyrics`, but also says whether an empty result was an outage rather than a real miss. */
  async getLyricsWithStatus(input: LyricsLookup): Promise<LyricsLookupOutcome> {
    const title = input.title.trim();
    const artist = input.artist.trim();
    const key = `${artist.normalize('NFKC').trim()} - ${title.normalize('NFKC').trim()}`.toLocaleLowerCase('en-US');
    const cached = readCache(key);
    if (cached !== undefined) return { lyrics: cached, unavailable: false };
    const pending = inflight.get(key);
    if (pending) return pending;
    const lookup = this.lookup({ title, artist, durationSeconds: input.durationSeconds }, key).finally(() => inflight.delete(key));
    inflight.set(key, lookup);
    return lookup;
  }

  private async lookup(input: LyricsLookup, key: string): Promise<LyricsLookupOutcome> {
    // Only a definite "not found" from lrclib is cached as a miss. Timeouts, network errors
    // and 5xx responses are transient: caching them would hide lyrics for minutes.
    let transientFailure = false;
    const request = async (url: string): Promise<unknown> => {
      try {
        const response = await this.fetchFn(url, { signal: AbortSignal.timeout(LRCLIB_TIMEOUT_MS), headers: { Accept: 'application/json' } });
        if (!response.ok) {
          if (response.status !== 404) transientFailure = true;
          return null;
        }
        return await response.json();
      } catch {
        transientFailure = true;
        return null;
      }
    };

    const cleanTitle = input.title.replace(/\s*-\s*Remastered.*/i, '').replace(/\s*\(feat\..*?\)/i, '').replace(/\s*\(with.*?\)/i, '').trim();
    const getParams = new URLSearchParams({ track_name: cleanTitle, artist_name: input.artist });
    if (input.durationSeconds) getParams.set('duration', String(Math.round(input.durationSeconds)));
    let candidate = await request(`https://lrclib.net/api/get?${getParams}`) as Record<string, unknown> | null;
    if (!candidate?.syncedLyrics && !candidate?.plainLyrics) {
      const matches = await request(`https://lrclib.net/api/search?${new URLSearchParams({ q: `${input.artist} ${cleanTitle}` })}`);
      if (Array.isArray(matches) && matches.length > 0) {
        candidate = (matches.find((item: Record<string, unknown>) => item?.syncedLyrics) ?? matches[0]) as Record<string, unknown>;
      }
    }

    if (!candidate || typeof candidate !== 'object') {
      if (!transientFailure) writeCache(key, null);
      return { lyrics: null, unavailable: transientFailure };
    }
    const lines = typeof candidate.syncedLyrics === 'string' ? parseLrc(candidate.syncedLyrics) : [];
    const result: LyricsResult = {
      synced: lines.length > 0,
      lines,
      plainLyrics: typeof candidate.plainLyrics === 'string' && candidate.plainLyrics ? candidate.plainLyrics : null,
      title: typeof candidate.trackName === 'string' && candidate.trackName ? candidate.trackName : input.title,
      artist: typeof candidate.artistName === 'string' && candidate.artistName ? candidate.artistName : input.artist,
    };
    writeCache(key, result);
    return { lyrics: result, unavailable: false };
  }
}
