import { describe, expect, it, vi } from 'vitest';
import type { SpotifyTrack } from '../../integrations/spotify/ports/spotify-catalog.port.js';
import type { LyricsLookupOutcome, LyricsProvider, LyricsResult, LyricsStatusProvider } from '../../integrations/spotify/ports/lyrics-provider.port.js';
import type { CatalogRepository, ContentFilterSettings } from '../ports/catalog.repository.js';
import { CatalogContentFilter } from './content-filter.js';

const track: SpotifyTrack = {
  spotify_uri: 'spotify:track:0000000000000000000001', spotify_id: '1', title: 'Song', artist: 'Artist',
  artist_id: 'artist', album: 'Album', cover_url: '', duration_ms: 180_000, explicit: false, popularity: 90,
};
const lyricsOf = (plainLyrics: string | null, lines: LyricsResult['lines'] = []): LyricsResult => ({ synced: lines.length > 0, lines, plainLyrics, title: 'Song', artist: 'Artist' });

function filterWith(lyrics: LyricsProvider, overrides: Partial<ContentFilterSettings> = {}) {
  const settings: ContentFilterSettings = { lyrics_filter_enabled: true, block_unverified_obscure_tracks: true, min_popularity_without_lyrics: 15, ...overrides };
  const repository: Pick<CatalogRepository, 'loadModerationSnapshot' | 'loadContentFilterSettings'> = {
    loadModerationSnapshot: async () => ({ blockedSpotifyIds: new Set(), blockedArtistIds: new Set(), blockedArtistNames: new Set(), blockedKeywords: [] }),
    loadContentFilterSettings: async () => settings,
  };
  return new CatalogContentFilter(repository, lyrics);
}
const decide = async (filter: CatalogContentFilter, item = track) => (await filter.evaluate([item], { includeLyrics: true }))[0]!;
const withStatus = (outcome: LyricsLookupOutcome): LyricsStatusProvider => ({ getLyrics: async () => outcome.lyrics, getLyricsWithStatus: async () => outcome });

describe('CatalogContentFilter requires lyrics', () => {
  it('blocks a very popular track when no lyrics are found', async () => {
    const decision = await decide(filterWith(withStatus({ lyrics: null, unavailable: false })));
    expect(decision).toEqual({ allowed: false, reason: 'Şarkının sözleri bulunamadığı için eklenemedi' });
  });

  it('blocks a track whose lyrics entry is empty (for example an instrumental)', async () => {
    expect((await decide(filterWith(withStatus({ lyrics: lyricsOf(null), unavailable: false })))).allowed).toBe(false);
    expect((await decide(filterWith(withStatus({ lyrics: lyricsOf(''), unavailable: false })))).allowed).toBe(false);
  });

  it('blocks a track with no popularity value as well', async () => {
    const withoutPopularity: Partial<SpotifyTrack> = { ...track };
    delete withoutPopularity.popularity;
    expect((await decide(filterWith(withStatus({ lyrics: null, unavailable: false })), withoutPopularity as SpotifyTrack)).allowed).toBe(false);
  });

  it('blocks with a retry message when the lyrics service is down, and does not report "no lyrics"', async () => {
    const decision = await decide(filterWith(withStatus({ lyrics: null, unavailable: true })));
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('tekrar deneyin');
  });

  it('blocks when the lyrics lookup throws (providers without an outage flag)', async () => {
    const decision = await decide(filterWith({ getLyrics: vi.fn().mockRejectedValue(new Error('network')) }));
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('tekrar deneyin');
  });

  it('blocks with a plain provider that returns null', async () => {
    expect((await decide(filterWith({ getLyrics: async () => null }))).reason).toBe('Şarkının sözleri bulunamadığı için eklenemedi');
  });

  it('allows a clean track that has plain lyrics', async () => {
    expect((await decide(filterWith(withStatus({ lyrics: lyricsOf('hello sunshine, love is in the air'), unavailable: false })))).allowed).toBe(true);
  });

  it('allows a clean track that only has synced lines', async () => {
    const lyrics = lyricsOf(null, [{ time: 1, text: 'hello sunshine' }, { time: 5, text: 'love is in the air' }]);
    expect((await decide(filterWith(withStatus({ lyrics, unavailable: false })))).allowed).toBe(true);
  });

  it('still blocks profane lyrics', async () => {
    expect((await decide(filterWith(withStatus({ lyrics: lyricsOf('siktir git buradan'), unavailable: false })))).allowed).toBe(false);
  });

  it('lets lyricless tracks through when the admin turned the unverified-track block off', async () => {
    expect((await decide(filterWith(withStatus({ lyrics: null, unavailable: false }), { block_unverified_obscure_tracks: false }))).allowed).toBe(true);
  });

  it('does not look at lyrics at all when the lyrics filter is disabled', async () => {
    const getLyrics = vi.fn();
    const filter = filterWith({ getLyrics }, { lyrics_filter_enabled: false });
    expect((await decide(filter)).allowed).toBe(true);
    expect(getLyrics).not.toHaveBeenCalled();
  });

  it('does not look up lyrics for search-time checks (includeLyrics false)', async () => {
    const getLyrics = vi.fn();
    const [decision] = await filterWith({ getLyrics }).evaluate([track], { includeLyrics: false });
    expect(decision!.allowed).toBe(true);
    expect(getLyrics).not.toHaveBeenCalled();
  });
});
