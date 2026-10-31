import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios, { AxiosError, AxiosHeaders } from 'axios';

vi.mock('axios', async (importOriginal) => {
    const actual = await importOriginal<typeof import('axios')>();
    return { ...actual, default: { ...actual.default, get: vi.fn(), isAxiosError: actual.isAxiosError } };
});

const mockedGet = vi.mocked(axios.get);

function httpError(status: number) {
    const config = { headers: new AxiosHeaders() };
    return new AxiosError(`status ${status}`, 'ERR_BAD_REQUEST', config as never, null, {
        status, statusText: '', headers: {}, config, data: {},
    } as never);
}

const syncedHit = { data: { trackName: 'BoRdErSz', artistName: 'ZAYN', syncedLyrics: '[00:01.00] Give me all of this', plainLyrics: null } };

let uniqueSong = 0;
const nextSong = () => ({ title: `Song ${++uniqueSong}`, artist: 'ZAYN', durationSeconds: 239 });

describe('fetchLyrics caching', () => {
    let fetchLyrics: typeof import('./lyrics').fetchLyrics;

    beforeEach(async () => {
        mockedGet.mockReset();
        ({ fetchLyrics } = await import('./lyrics'));
    });

    it('does not remember a timeout as "no lyrics", so the next request retries lrclib', async () => {
        const song = nextSong();
        const timeout = new AxiosError('timeout of 5000ms exceeded', 'ECONNABORTED');
        mockedGet.mockRejectedValueOnce(timeout).mockRejectedValueOnce(timeout);

        expect(await fetchLyrics(song)).toBeNull();

        mockedGet.mockResolvedValueOnce(syncedHit);
        const retried = await fetchLyrics(song);
        expect(retried?.synced).toBe(true);
        expect(retried?.lines[0].text).toBe('Give me all of this');
    });

    it('caches a definite miss (404 and an empty search)', async () => {
        const song = nextSong();
        mockedGet.mockRejectedValueOnce(httpError(404)).mockResolvedValueOnce({ data: [] });

        expect(await fetchLyrics(song)).toBeNull();
        expect(await fetchLyrics(song)).toBeNull();
        expect(mockedGet).toHaveBeenCalledTimes(2);
    });

    it('shares one lrclib lookup between concurrent requests for the same song', async () => {
        const song = nextSong();
        let resolveGet: (value: unknown) => void = () => {};
        mockedGet.mockReturnValueOnce(new Promise((resolve) => { resolveGet = resolve; }) as never);

        const first = fetchLyrics(song);
        const second = fetchLyrics({ ...song, title: `  ${song.title} ` });
        resolveGet(syncedHit);

        const [a, b] = await Promise.all([first, second]);
        expect(a).toBe(b);
        expect(mockedGet).toHaveBeenCalledTimes(1);
    });
});

describe('fetchLyricsWithStatus', () => {
    let fetchLyricsWithStatus: typeof import('./lyrics').fetchLyricsWithStatus;

    beforeEach(async () => {
        mockedGet.mockReset();
        ({ fetchLyricsWithStatus } = await import('./lyrics'));
    });

    it('reports an lrclib outage (5xx) as unavailable, not as "no lyrics"', async () => {
        mockedGet.mockRejectedValueOnce(httpError(502)).mockRejectedValueOnce(httpError(502));

        expect(await fetchLyricsWithStatus(nextSong())).toEqual({ lyrics: null, unavailable: true });
    });

    it('reports a definite miss as available with no lyrics', async () => {
        mockedGet.mockRejectedValueOnce(httpError(404)).mockResolvedValueOnce({ data: [] });

        expect(await fetchLyricsWithStatus(nextSong())).toEqual({ lyrics: null, unavailable: false });
    });

    it('serves a cached hit as available', async () => {
        const song = nextSong();
        mockedGet.mockResolvedValueOnce(syncedHit);
        await fetchLyricsWithStatus(song);

        const cached = await fetchLyricsWithStatus(song);
        expect(cached.unavailable).toBe(false);
        expect(cached.lyrics?.synced).toBe(true);
        expect(mockedGet).toHaveBeenCalledTimes(1);
    });
});
