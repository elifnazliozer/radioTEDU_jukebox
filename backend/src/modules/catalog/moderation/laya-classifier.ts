import { createHash } from 'node:crypto';

/** Result of scoring a song's lyrics with a model: how many lyric chunks were judged profane. */
export interface LyricsProfanityVerdict {
  flagged: number;
  total: number;
  /** flagged / total, 0 when nothing could be scored. */
  ratio: number;
  /** True when the ratio is strictly above the configured block ratio ("50% + 1"). */
  blocked: boolean;
}

export interface LyricsProfanityClassifier {
  /** Resolves to `null` when the model is unavailable, so callers can fall back to the keyword filter. */
  classify(lines: string[]): Promise<LyricsProfanityVerdict | null>;
}

export interface LayaClassifierOptions {
  baseUrl: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  /** A chunk counts as profane when P(profane) is at least this. */
  chunkThreshold?: number;
  /** The song is blocked when the share of profane chunks is strictly above this. */
  blockRatio?: number;
  linesPerChunk?: number;
  maxChunks?: number;
  fetchFn?: FetchLike;
}

type FetchLike = (url: string, init: { method: string; signal: AbortSignal; headers: Record<string, string>; body: string }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

const QUESTION = {
  profanity: {
    type: 'noul',
    instructions: 'Does `text` contain profanity, vulgar swear words or obscene insults?',
  },
};

const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;

// laya-serve answers 413 above 64 states per batch and 50,000 characters per state, so stay well inside both.
const MAX_BATCH_STATES = 64;
const MAX_CHUNK_CHARS = 800;
const MAX_IN_FLIGHT = 2;

/** Drops control characters and lone surrogates, which make `JSON.stringify` output the server rejects. */
export function sanitizeLyricText(text: string): string {
  return text
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');
}

/** Groups lyric lines into small windows so the model sees a little context, and caps how many it is asked about. */
export function chunkLyricLines(lines: string[], linesPerChunk: number, maxChunks: number): string[] {
  const cleaned = lines.map((line) => sanitizeLyricText(line).trim()).filter(Boolean);
  const chunks: string[] = [];
  for (let index = 0; index < cleaned.length; index += linesPerChunk) {
    const joined = cleaned.slice(index, index + linesPerChunk).join('\n');
    // A lyric with no line breaks would otherwise become one oversized request state.
    for (let start = 0; start < joined.length; start += MAX_CHUNK_CHARS) chunks.push(joined.slice(start, start + MAX_CHUNK_CHARS));
  }
  if (chunks.length <= maxChunks) return chunks;
  // Evenly sample very long lyrics instead of scoring only the start.
  return Array.from({ length: maxChunks }, (_, i) => chunks[Math.floor((i * chunks.length) / maxChunks)]!);
}

/**
 * Talks to a `laya-serve` instance (https://huggingface.co/convaiinnovations/laya) over its batch endpoint.
 * Laya is a general decision model, so profanity is asked as a yes/no question per lyric chunk.
 */
export class LayaProfanityClassifier implements LyricsProfanityClassifier {
  private readonly cache = new Map<string, { expiresAt: number; value: LyricsProfanityVerdict }>();
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly chunkThreshold: number;
  private readonly blockRatio: number;
  private readonly linesPerChunk: number;
  private readonly maxChunks: number;
  private readonly fetchFn: FetchLike;

  constructor(private readonly options: LayaClassifierOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.model = options.model ?? 'multilingual';
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.chunkThreshold = options.chunkThreshold ?? 0.5;
    this.blockRatio = options.blockRatio ?? 0.5;
    this.linesPerChunk = options.linesPerChunk ?? 4;
    // 40 chunks of 4 lines cover 160 lines, more than almost any song, and keep one check to a few seconds on CPU.
    this.maxChunks = Math.min(options.maxChunks ?? 40, MAX_BATCH_STATES);
    this.fetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
  }

  async classify(lines: string[]): Promise<LyricsProfanityVerdict | null> {
    const chunks = chunkLyricLines(lines, this.linesPerChunk, this.maxChunks);
    if (!chunks.length) return { flagged: 0, total: 0, ratio: 0, blocked: false };

    const key = createHash('sha1').update(chunks.join('\u0000')).digest('hex');
    const cached = this.readCache(key);
    if (cached) return cached;

    const scores = await this.limited(() => this.scoreChunks(chunks));
    if (!scores) return null;
    const flagged = scores.filter((score) => score >= this.chunkThreshold).length;
    const ratio = flagged / scores.length;
    const verdict: LyricsProfanityVerdict = { flagged, total: scores.length, ratio, blocked: ratio > this.blockRatio };
    this.writeCache(key, verdict);
    return verdict;
  }

  // The service runs one forward pass at a time and answers 503 beyond its own cap, so queue here instead.
  private inFlight = 0;
  private readonly waiting: Array<() => void> = [];

  private async limited<T>(task: () => Promise<T>): Promise<T> {
    // A finishing task hands its slot straight to the next waiter, so the cap can never be exceeded.
    if (this.inFlight >= MAX_IN_FLIGHT) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.inFlight++;
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.inFlight--;
    }
  }

  private async scoreChunks(chunks: string[]): Promise<number[] | null> {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
      if (this.options.apiKey) headers.Authorization = `Bearer ${this.options.apiKey}`;
      const response = await this.fetchFn(`${this.baseUrl}/v1/systemone/batch`, {
        method: 'POST',
        signal: AbortSignal.timeout(this.timeoutMs),
        headers,
        body: JSON.stringify({ states: chunks.map((text) => ({ text })), questions: QUESTION, model: this.model }),
      });
      if (!response.ok) return null;
      const body = await response.json() as { results?: Array<{ answers?: { profanity?: { noul?: unknown } } }> };
      if (!Array.isArray(body.results) || body.results.length !== chunks.length) return null;
      const scores = body.results.map((item) => item?.answers?.profanity?.noul);
      return scores.every((score): score is number => typeof score === 'number' && Number.isFinite(score)) ? scores : null;
    } catch {
      return null;
    }
  }

  private readCache(key: string): LyricsProfanityVerdict | undefined {
    const cached = this.cache.get(key);
    if (!cached) return undefined;
    this.cache.delete(key);
    if (cached.expiresAt <= Date.now()) return undefined;
    this.cache.set(key, cached);
    return cached.value;
  }

  private writeCache(key: string, value: LyricsProfanityVerdict) {
    this.cache.delete(key);
    this.cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    while (this.cache.size > CACHE_MAX_ENTRIES) this.cache.delete(this.cache.keys().next().value!);
  }
}
