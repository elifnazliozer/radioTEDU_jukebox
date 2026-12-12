import { describe, expect, it, vi } from 'vitest';
import type { SpotifyCatalogProvider, SpotifyTrack } from '../integrations/spotify/ports/spotify-catalog.port.js';
import type { LyricsProvider } from '../integrations/spotify/ports/lyrics-provider.port.js';
import type { CatalogRepository, CatalogTrackSearch, ContentFilterSettings } from './ports/catalog.repository.js';
import { CatalogService, collectFilteredSpotifyTracks } from './catalog.service.js';
import { checkProfanityText } from './moderation/profanity.js';

const makeTrack = (index: number, overrides: Partial<SpotifyTrack> = {}): SpotifyTrack => ({
  spotify_uri: `spotify:track:${String(index).padStart(22, '0')}`, spotify_id: String(index), title: `Song ${index}`, artist: 'Artist',
  artist_id: 'artist', album: 'Album', cover_url: '', duration_ms: 180_000, explicit: false, popularity: 50, ...overrides,
});
const page = (start: number, count: number, explicitEvery = 0) => Array.from({ length: count }, (_, i) => makeTrack(start + i, { explicit: explicitEvery > 0 && (start + i) % explicitEvery === 0 }));
const settings: ContentFilterSettings = { lyrics_filter_enabled: true, block_unverified_obscure_tracks: true, min_popularity_without_lyrics: 15 };

function createService(options: { tracks?: (offset: number) => SpotifyTrack[]; lyrics?: LyricsProvider; keywords?: string[]; blockedArtistNames?: string[] } = {}) {
  const repository: CatalogRepository = {
    listLocalSongs: vi.fn().mockResolvedValue([]),
    loadModerationSnapshot: vi.fn().mockResolvedValue({ blockedSpotifyIds: new Set(), blockedArtistIds: new Set(), blockedArtistNames: new Set(options.blockedArtistNames ?? []), blockedKeywords: options.keywords ?? [] }),
    loadContentFilterSettings: vi.fn().mockResolvedValue(settings),
  };
  const searchTracks = vi.fn(async (_query: string, _market: string, _limit: number, offset = 0) => (options.tracks ?? (() => []))(offset));
  const spotify = { searchTracks } as unknown as SpotifyCatalogProvider & CatalogTrackSearch;
  return { service: new CatalogService(repository, spotify, options.lyrics), searchTracks };
}

describe('collectFilteredSpotifyTracks', () => {
  it('keeps paging until 10 tracks pass the filter', async () => {
    const searchPage = vi.fn(async (offset: number) => page(offset, 10, 2));
    const kept = await collectFilteredSpotifyTracks({ searchPage, filterTracks: async (tracks) => tracks.filter((track) => !track.explicit) });
    expect(kept).toHaveLength(10);
    expect(searchPage.mock.calls.map(([offset]) => offset)).toEqual([0, 10]);
  });

  it('stops at the page cap, on an empty page, or when a page repeats', async () => {
    const allExplicit = vi.fn(async (offset: number) => page(offset, 10, 1));
    await collectFilteredSpotifyTracks({ searchPage: allExplicit, filterTracks: async () => [] });
    expect(allExplicit).toHaveBeenCalledTimes(6);

    const empty = vi.fn(async (offset: number) => offset === 0 ? page(0, 3) : []);
    expect(await collectFilteredSpotifyTracks({ searchPage: empty, filterTracks: async (tracks) => tracks })).toHaveLength(3);

    const ignoresOffset = vi.fn(async () => page(0, 4));
    expect(await collectFilteredSpotifyTracks({ searchPage: ignoresOffset, filterTracks: async (tracks) => tracks })).toHaveLength(4);
    expect(ignoresOffset).toHaveBeenCalledTimes(2);
  });

  it('follows the returned count when Spotify returns short pages', async () => {
    const searchPage = vi.fn(async (offset: number) => page(offset, 5));
    await collectFilteredSpotifyTracks({ searchPage, filterTracks: async (tracks) => tracks });
    expect(searchPage.mock.calls.map(([offset]) => offset)).toEqual([0, 5]);
  });
});

describe('CatalogService search and queue admission', () => {
  it('returns up to 10 filtered Spotify results with search-time checks only', async () => {
    const lyrics = { getLyrics: vi.fn().mockResolvedValue(null) };
    const { service } = createService({ tracks: (offset) => page(offset, 10, 3), lyrics });
    const result = await service.listSongs({ search: 'song', page: 1 });
    expect(result.items).toHaveLength(10);
    expect(result.items.every((item) => item.source_type === 'spotify' && !item.is_explicit)).toBe(true);
  });

  it('rejects profane lyrics and every track without lyrics at queue time, however popular', async () => {
    const lyrics = { getLyrics: vi.fn(async ({ title }: { title: string }) => title === 'Song 1' ? { synced: false, lines: [], plainLyrics: 'siktir git', title, artist: 'Artist' } : null) };
    const { service } = createService({ lyrics });
    await expect(service.checkSpotifyTrack(makeTrack(1))).resolves.toMatchObject({ allowed: false, reason: expect.stringContaining('uygunsuz/küfürlü') });
    await expect(service.checkSpotifyTrack(makeTrack(2, { popularity: 3 }))).resolves.toMatchObject({ allowed: false, reason: expect.stringContaining('sözleri bulunamadı') });
    await expect(service.checkSpotifyTrack(makeTrack(3, { popularity: 80 }))).resolves.toMatchObject({ allowed: false, reason: expect.stringContaining('sözleri bulunamadı') });
  });

  it('matches blocked keywords as whole words in titles', async () => {
    const { service } = createService({ keywords: ['aq'] });
    await expect(service.canQueueSpotifyTrack(makeTrack(1, { title: 'Aquarius' }))).resolves.toBe(true);
    await expect(service.checkSpotifyTrack(makeTrack(2, { title: 'Song aq' }))).resolves.toMatchObject({ allowed: false, reason: expect.stringContaining('engellendi') });
  });
});

describe('checkProfanityText', () => {
  it('detects built-in patterns through Turkish and leetspeak normalization and custom keywords', () => {
    expect(checkProfanityText('S1KT1R')).toEqual({ isProfane: true, matchedWord: 'siktir' });
    expect(checkProfanityText('a sunny day in the park')).toEqual({ isProfane: false });
    expect(checkProfanityText('çok kötü kelime', ['kötü'])).toEqual({ isProfane: true, matchedWord: 'kötü' });
  });
});
