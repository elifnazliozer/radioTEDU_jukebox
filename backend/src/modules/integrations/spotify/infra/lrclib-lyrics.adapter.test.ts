import { describe, expect, it, vi } from 'vitest';
import { LrclibLyricsAdapter } from './lrclib-lyrics.adapter.js';

const syncedHit = { trackName: 'BoRdErSz', artistName: 'ZAYN', syncedLyrics: '[00:01.00] Give me all of this', plainLyrics: null };

function reply(status: number, body: unknown = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// The cache is shared across adapter instances, so every test uses its own song.
let uniqueSong = 0;
const nextSong = () => ({ title: `Song ${++uniqueSong}`, artist: 'ZAYN', durationSeconds: 239 });

describe('LrclibLyricsAdapter', () => {
  it('does not remember a timeout as "no lyrics", so the next request retries lrclib', async () => {
    const song = nextSong();
    const fetchFn = vi.fn()
      .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
      .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
      .mockResolvedValueOnce(reply(200, syncedHit));
    const adapter = new LrclibLyricsAdapter(fetchFn);

    expect(await adapter.getLyricsWithStatus(song)).toEqual({ lyrics: null, unavailable: true });
    const retried = await adapter.getLyrics(song);
    expect(retried?.synced).toBe(true);
    expect(retried?.lines[0]?.text).toBe('Give me all of this');
  });

  it('reports an lrclib outage (5xx) as unavailable, not as "no lyrics"', async () => {
    const fetchFn = vi.fn().mockResolvedValue(reply(502));
    expect(await new LrclibLyricsAdapter(fetchFn).getLyricsWithStatus(nextSong())).toEqual({ lyrics: null, unavailable: true });
  });

  it('caches a definite miss (404 and an empty search)', async () => {
    const song = nextSong();
    const fetchFn = vi.fn().mockResolvedValueOnce(reply(404)).mockResolvedValueOnce(reply(200, []));
    const adapter = new LrclibLyricsAdapter(fetchFn);

    expect(await adapter.getLyricsWithStatus(song)).toEqual({ lyrics: null, unavailable: false });
    expect(await adapter.getLyricsWithStatus(song)).toEqual({ lyrics: null, unavailable: false });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('sends the rounded duration and shares one lookup between concurrent requests', async () => {
    const song = { ...nextSong(), durationSeconds: 238.6 };
    let resolve: (value: unknown) => void = () => {};
    const fetchFn = vi.fn().mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const adapter = new LrclibLyricsAdapter(fetchFn);

    const first = adapter.getLyricsWithStatus(song);
    const second = adapter.getLyricsWithStatus({ ...song, title: `  ${song.title} ` });
    resolve(reply(200, syncedHit));
    const [a, b] = await Promise.all([first, second]);

    expect(a).toBe(b);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(new URL(fetchFn.mock.calls[0]![0] as string).searchParams.get('duration')).toBe('239');
  });

  it('serves a cached hit as available without calling lrclib again', async () => {
    const song = nextSong();
    const fetchFn = vi.fn().mockResolvedValueOnce(reply(200, syncedHit));
    const adapter = new LrclibLyricsAdapter(fetchFn);
    await adapter.getLyricsWithStatus(song);

    const cached = await adapter.getLyricsWithStatus(song);
    expect(cached.unavailable).toBe(false);
    expect(cached.lyrics?.title).toBe('BoRdErSz');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
