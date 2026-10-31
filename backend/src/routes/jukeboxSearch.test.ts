import { describe, expect, it } from 'vitest';
import { collectFilteredSpotifyTracks, mergeSongCatalogSearchResults } from './jukebox';
import { normalizeSpotifySearchLimit, toCatalogSongSearchItem } from '../services/spotify';

describe('jukebox song catalog search', () => {
  it('preserves spotify results with hybrid source metadata', () => {
    const spotifyItem = toCatalogSongSearchItem({
      spotify_uri: 'spotify:track:1',
      spotify_id: 'track-1',
      title: 'Spotify Song',
      artist: 'Spotify Artist',
      artist_id: 'artist-1',
      album: 'Spotify Album',
      cover_url: 'https://example.com/cover.jpg',
      duration_ms: 180000,
      explicit: false,
    });

    expect(spotifyItem).toMatchObject({
      id: null,
      source_type: 'spotify',
      visibility: 'public',
      asset_role: 'music',
      spotify_uri: 'spotify:track:1',
      file_url: null,
    });
  });

  it('merges spotify results with local public songs', () => {
    const merged = mergeSongCatalogSearchResults({
      spotifyTracks: [
        {
          spotify_uri: 'spotify:track:1',
          spotify_id: 'track-1',
          title: 'Spotify Song',
          artist: 'Spotify Artist',
          artist_id: 'artist-1',
          album: 'Spotify Album',
          cover_url: 'https://example.com/cover.jpg',
          duration_ms: 180000,
          explicit: false,
        },
      ],
      localSongs: [
        {
          id: 'local-1',
          source_type: 'local',
          visibility: 'public',
          asset_role: 'music',
          title: 'Local Song',
          artist: 'Local Artist',
          artist_id: null,
          album: null,
          cover_url: null,
          duration_ms: null,
          duration_seconds: 210,
          is_explicit: false,
          is_blocked: false,
          spotify_uri: null,
          spotify_id: null,
          file_url: '/uploads/songs/local-song.mp3',
          play_count: 12,
          is_active: true,
        },
      ],
    });

    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ source_type: 'spotify', visibility: 'public' });
    expect(merged[1]).toMatchObject({
      id: 'local-1',
      source_type: 'local',
      visibility: 'public',
      asset_role: 'music',
      file_url: '/uploads/songs/local-song.mp3',
      duration_ms: 210000,
    });
  });

  it('excludes hidden local songs from merged user search results', () => {
    const merged = mergeSongCatalogSearchResults({
      spotifyTracks: [],
      localSongs: [
        {
          id: 'hidden-1',
          source_type: 'local',
          visibility: 'hidden',
          asset_role: 'ad',
          title: 'Hidden Ad',
          artist: 'Station',
          artist_id: null,
          album: null,
          cover_url: null,
          duration_ms: null,
          duration_seconds: 30,
          is_explicit: false,
          is_blocked: false,
          spotify_uri: null,
          spotify_id: null,
          file_url: '/uploads/songs/hidden-ad.mp3',
          play_count: 0,
          is_active: true,
        },
        {
          id: 'local-1',
          source_type: 'local',
          visibility: 'public',
          asset_role: 'music',
          title: 'Visible Local Song',
          artist: 'Local Artist',
          artist_id: null,
          album: null,
          cover_url: null,
          duration_ms: 240000,
          duration_seconds: 240,
          is_explicit: false,
          is_blocked: false,
          spotify_uri: null,
          spotify_id: null,
          file_url: '/uploads/songs/visible-local-song.mp3',
          play_count: 3,
          is_active: true,
        },
      ],
    });

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      id: 'local-1',
      source_type: 'local',
      visibility: 'public',
    });
  });

  it('clamps spotify search limits to the current API-safe range', () => {
    expect(normalizeSpotifySearchLimit(20)).toBe(10);
    expect(normalizeSpotifySearchLimit(50)).toBe(10);
    expect(normalizeSpotifySearchLimit(5.8)).toBe(5);
    expect(normalizeSpotifySearchLimit(0)).toBe(1);
  });

  describe('collectFilteredSpotifyTracks', () => {
    const track = (n: number, explicit = false) => ({
      spotify_uri: `spotify:track:${n}`,
      spotify_id: `track-${n}`,
      title: `Song ${n}`,
      artist: 'Artist',
      artist_id: 'artist',
      album: 'Album',
      cover_url: '',
      duration_ms: 180000,
      explicit,
    });
    // 100 results; every track whose number ends in 1-7 is explicit, so 3 of each 10 survive.
    const catalog = Array.from({ length: 100 }, (_, i) => track(i, i % 10 >= 1 && i % 10 <= 7));
    const dropExplicit = async (tracks: ReturnType<typeof track>[]) => tracks.filter((t) => !t.explicit);

    it('keeps paging until 10 tracks pass the filter', async () => {
      const offsets: number[] = [];
      const result = await collectFilteredSpotifyTracks({
        searchPage: async (offset, limit) => {
          offsets.push(offset);
          return { tracks: catalog.slice(offset, offset + limit), total: catalog.length };
        },
        filterTracks: dropExplicit,
      });

      expect(result).toHaveLength(10);
      expect(result.every((t) => !t.explicit)).toBe(true);
      expect(offsets).toEqual([0, 10, 20, 30]);
    });

    it('stops at the page cap so a mostly explicit search cannot fan out forever', async () => {
      const allExplicit = Array.from({ length: 100 }, (_, i) => track(i, i !== 0));
      let calls = 0;
      const result = await collectFilteredSpotifyTracks({
        searchPage: async (offset, limit) => {
          calls += 1;
          return { tracks: allExplicit.slice(offset, offset + limit), total: allExplicit.length };
        },
        filterTracks: dropExplicit,
        maxPages: 5,
      });

      expect(calls).toBe(5);
      expect(result).toHaveLength(1);
    });

    it('keeps paging when Spotify under-reports the total on early pages', async () => {
      const offsets: number[] = [];
      const result = await collectFilteredSpotifyTracks({
        searchPage: async (offset, limit) => {
          offsets.push(offset);
          // Spotify reports total=10 on the first page even though more pages follow.
          return { tracks: catalog.slice(offset, offset + limit), total: offset + limit };
        },
        filterTracks: dropExplicit,
      });

      expect(result).toHaveLength(10);
      expect(offsets).toEqual([0, 10, 20, 30]);
    });

    it('stops when Spotify has no more results', async () => {
      let calls = 0;
      const result = await collectFilteredSpotifyTracks({
        searchPage: async (offset, limit) => {
          calls += 1;
          return { tracks: catalog.slice(offset, Math.min(offset + limit, 4)), total: 4 };
        },
        filterTracks: async (tracks) => tracks,
      });

      // The second request comes back empty, which ends the search.
      expect(calls).toBe(2);
      expect(result).toHaveLength(4);
    });

    it('keeps going when Spotify returns short pages, following the returned count', async () => {
      const offsets: number[] = [];
      const result = await collectFilteredSpotifyTracks({
        searchPage: async (offset) => {
          offsets.push(offset);
          // Some queries come back 5 at a time even though more results follow.
          return { tracks: catalog.slice(offset, offset + 5), total: 5 };
        },
        filterTracks: dropExplicit,
      });

      expect(offsets).toEqual([0, 5, 10, 15, 20, 25]);
      expect(result.map((t) => t.spotify_uri)).toEqual(
        [0, 8, 9, 10, 18, 19, 20, 28, 29].map((n) => `spotify:track:${n}`),
      );
    });
  });
});
