import { describe, expect, it, vi } from 'vitest';
import type { LyricsResult } from '../../integrations/spotify/ports/lyrics-provider.port.js';
import type { SpotifyTrack } from '../../integrations/spotify/ports/spotify-catalog.port.js';
import type { CatalogRepository, ContentFilterSettings } from '../ports/catalog.repository.js';
import { CatalogContentFilter } from './content-filter.js';
import { chunkLyricLines, LayaProfanityClassifier, sanitizeLyricText, type LyricsProfanityClassifier } from './laya-classifier.js';

function batchResponse(scores: number[]) {
  return { ok: true, status: 200, json: async () => ({ results: scores.map((noul) => ({ answers: { profanity: { noul } } })) }) };
}

const lines = Array.from({ length: 8 }, (_, i) => `line ${i}`); // 2 chunks of 4 lines

describe('chunkLyricLines', () => {
  it('groups non-empty lines and evenly samples very long lyrics', () => {
    expect(chunkLyricLines(['a', '', ' b ', 'c', 'd', 'e'], 2, 10)).toEqual(['a\nb', 'c\nd', 'e']);
    const long = Array.from({ length: 100 }, (_, i) => `l${i}`);
    const sampled = chunkLyricLines(long, 1, 10);
    expect(sampled).toHaveLength(10);
    expect(sampled[0]).toBe('l0');
    expect(sampled[9]).toBe('l90');
  });
});

describe('request safety limits', () => {
  it('splits a lyric with no line breaks instead of sending one oversized state', () => {
    expect(chunkLyricLines(['word '.repeat(1000)], 4, 40).length).toBe(7); // 5,000 characters in 800-character pieces
    const chunks = chunkLyricLines(['word '.repeat(10000)], 4, 40); // 63 pieces, sampled down to the cap
    expect(chunks.length).toBe(40);
    expect(chunks.every((chunk) => chunk.length <= 800)).toBe(true);
  });

  it('never asks for more chunks than laya-serve accepts per batch (64)', async () => {
    const fetchFn = vi.fn(async (_url: string, init: { body: string }) => {
      const count = JSON.parse(init.body).states.length as number;
      return batchResponse(Array(count).fill(0));
    });
    await new LayaProfanityClassifier({ baseUrl: 'http://laya:8000', maxChunks: 500, fetchFn }).classify(Array.from({ length: 2000 }, (_, i) => `line ${i}`));
    expect(JSON.parse(fetchFn.mock.calls[0]![1].body).states.length).toBeLessThanOrEqual(64);
  });

  it('removes control characters and lone surrogates so the JSON body is always valid', async () => {
    expect(sanitizeLyricText('a\u0000b\u0007c\ud800d\udc00e')).toBe('a b c�d�e');
    expect(sanitizeLyricText('Türkçe 日本語 🎵')).toBe('Türkçe 日本語 🎵');
    const fetchFn = vi.fn().mockResolvedValue(batchResponse([0]));
    await new LayaProfanityClassifier({ baseUrl: 'http://laya:8000', fetchFn }).classify(['bad \ud800 text', 'x\u0000y']);
    const body = fetchFn.mock.calls[0]![1].body as string;
    expect(() => JSON.parse(body)).not.toThrow();
    expect(body).not.toMatch(/\\ud800|\\u0000/i);
  });

  it('keeps at most 2 requests in flight and still answers every caller', async () => {
    let active = 0;
    let peak = 0;
    const fetchFn = vi.fn(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return batchResponse([0]);
    });
    const classifier = new LayaProfanityClassifier({ baseUrl: 'http://laya:8000', fetchFn });
    const verdicts = await Promise.all(Array.from({ length: 12 }, (_, i) => classifier.classify([`song ${i}`])));
    expect(verdicts.every((verdict) => verdict?.total === 1)).toBe(true);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it('frees the slot after a failure so later requests are not stuck', async () => {
    const fetchFn = vi.fn().mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down')).mockResolvedValue(batchResponse([0]));
    const classifier = new LayaProfanityClassifier({ baseUrl: 'http://laya:8000', fetchFn });
    expect(await Promise.all([classifier.classify(['a']), classifier.classify(['b'])])).toEqual([null, null]);
    expect((await classifier.classify(['c']))?.total).toBe(1);
  });
});

describe('LayaProfanityClassifier', () => {
  it('blocks only when strictly more than half of the chunks are profane', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(batchResponse([0.9, 0.1]))   // 1/2 = 50%: not blocked
      .mockResolvedValueOnce(batchResponse([0.9, 0.8]));  // 2/2: blocked
    const classifier = new LayaProfanityClassifier({ baseUrl: 'http://laya:8000/', fetchFn });
    const half = await classifier.classify(lines);
    expect(half).toMatchObject({ flagged: 1, total: 2, ratio: 0.5, blocked: false });
    const all = await classifier.classify(lines.map((line) => `${line} again`)); // different text, so no cache hit
    expect(all).toMatchObject({ blocked: true });
    expect(fetchFn.mock.calls[0]![0]).toBe('http://laya:8000/v1/systemone/batch');
  });

  it('sends the chunks, the question, the model and the bearer key', async () => {
    const fetchFn = vi.fn().mockResolvedValue(batchResponse([0, 0]));
    await new LayaProfanityClassifier({ baseUrl: 'http://laya:8000', apiKey: 'secret', model: 'multilingual', fetchFn }).classify(lines);
    const init = fetchFn.mock.calls[0]![1];
    expect(init.headers.Authorization).toBe('Bearer secret');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('multilingual');
    expect(body.states).toEqual([{ text: 'line 0\nline 1\nline 2\nline 3' }, { text: 'line 4\nline 5\nline 6\nline 7' }]);
    expect(body.questions.profanity.type).toBe('noul');
  });

  it('caches a verdict so the same lyrics are not scored twice', async () => {
    const fetchFn = vi.fn().mockResolvedValue(batchResponse([0.9, 0.9]));
    const classifier = new LayaProfanityClassifier({ baseUrl: 'http://laya:8000', fetchFn });
    await classifier.classify(lines);
    await classifier.classify(lines);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('returns null on HTTP errors, network errors and malformed or short responses', async () => {
    const make = (fetchFn: ReturnType<typeof vi.fn>) => new LayaProfanityClassifier({ baseUrl: 'http://laya:8000', fetchFn });
    expect(await make(vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) })).classify(lines)).toBeNull();
    expect(await make(vi.fn().mockRejectedValue(new Error('down'))).classify(lines)).toBeNull();
    expect(await make(vi.fn().mockResolvedValue(batchResponse([0.9]))).classify(lines)).toBeNull();
    expect(await make(vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ results: [{}, {}] }) })).classify(lines)).toBeNull();
  });

  it('does not call the model for empty lyrics', async () => {
    const fetchFn = vi.fn();
    const verdict = await new LayaProfanityClassifier({ baseUrl: 'http://laya:8000', fetchFn }).classify(['', '  ']);
    expect(verdict).toMatchObject({ total: 0, blocked: false });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('CatalogContentFilter with a lyrics classifier', () => {
  const track: SpotifyTrack = {
    spotify_uri: 'spotify:track:0000000000000000000001', spotify_id: '1', title: 'Song', artist: 'Artist',
    artist_id: 'artist', album: 'Album', cover_url: '', duration_ms: 180_000, explicit: false, popularity: 50,
  };
  const settings: ContentFilterSettings = { lyrics_filter_enabled: true, block_unverified_obscure_tracks: false, min_popularity_without_lyrics: 15 };
  const repository: Pick<CatalogRepository, 'loadModerationSnapshot' | 'loadContentFilterSettings'> = {
    loadModerationSnapshot: async () => ({ blockedSpotifyIds: new Set(), blockedArtistIds: new Set(), blockedArtistNames: new Set(), blockedKeywords: [] }),
    loadContentFilterSettings: async () => settings,
  };
  const lyricsOf = (text: string): LyricsResult => ({ synced: false, lines: [], plainLyrics: text, title: 'Song', artist: 'Artist' });
  const filter = (text: string, classifier?: LyricsProfanityClassifier) =>
    new CatalogContentFilter(repository, { getLyrics: async () => lyricsOf(text) }, classifier);

  it('blocks a song the model flags even though no keyword matches', async () => {
    const classify = vi.fn().mockResolvedValue({ flagged: 3, total: 4, ratio: 0.75, blocked: true });
    const [decision] = await filter('harmless looking words', { classify }).evaluate([track], { includeLyrics: true });
    expect(decision!.allowed).toBe(false);
    expect(decision!.reason).toContain('%75');
  });

  it('lets the song through when the model is below the block ratio', async () => {
    const classify = vi.fn().mockResolvedValue({ flagged: 1, total: 4, ratio: 0.25, blocked: false });
    const [decision] = await filter('harmless looking words', { classify }).evaluate([track], { includeLyrics: true });
    expect(decision!.allowed).toBe(true);
  });

  it('falls back to the keyword result when the model is unavailable', async () => {
    const classify = vi.fn().mockResolvedValue(null);
    const [clean] = await filter('harmless looking words', { classify }).evaluate([track], { includeLyrics: true });
    expect(clean!.allowed).toBe(true);
    const [profane] = await filter('siktir git buradan', { classify }).evaluate([track], { includeLyrics: true });
    expect(profane!.allowed).toBe(false);
  });

  it('blocks a keyword hit without calling the model', async () => {
    const classify = vi.fn();
    const [decision] = await filter('siktir git buradan', { classify }).evaluate([track], { includeLyrics: true });
    expect(decision!.allowed).toBe(false);
    expect(classify).not.toHaveBeenCalled();
  });

  it('does not repeat the matched profane word in the rejection reason', async () => {
    for (const lyrics of ['siktir git buradan', 'what a bitch', 'such a whore']) {
      const [decision] = await filter(lyrics).evaluate([track], { includeLyrics: true });
      expect(decision!.allowed).toBe(false);
      expect(decision!.reason).toBe('Şarkı sözlerinde uygunsuz/küfürlü içerik tespit edildi');
    }
  });

  it('does not use the model when the lyrics filter is disabled in settings', async () => {
    const classify = vi.fn();
    const disabled = new CatalogContentFilter(
      { ...repository, loadContentFilterSettings: async () => ({ ...settings, lyrics_filter_enabled: false }) },
      { getLyrics: async () => lyricsOf('x') }, { classify },
    );
    const [decision] = await disabled.evaluate([track], { includeLyrics: true });
    expect(decision!.allowed).toBe(true);
    expect(classify).not.toHaveBeenCalled();
  });
});
