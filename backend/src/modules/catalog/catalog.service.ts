import type { SpotifyCatalogProvider, SpotifyTrack } from '../integrations/spotify/ports/spotify-catalog.port.js';
import type { LyricsProvider } from '../integrations/spotify/ports/lyrics-provider.port.js';
import type { CatalogRepository, CatalogTrackSearch } from './ports/catalog.repository.js';
import { CatalogContentFilter, type ContentFilterDecision } from './moderation/content-filter.js';
import type { LyricsProfanityClassifier } from './moderation/laya-classifier.js';
import { toLocalCatalogDto, toSpotifyCatalogDto } from './catalog.dto.js';

export const LOCAL_CATALOG_PAGE_SIZE = 20;
export const SPOTIFY_SEARCH_TARGET_RESULTS = 10;
export const SPOTIFY_SEARCH_PAGE_SIZE = 10;
export const SPOTIFY_SEARCH_MAX_PAGES = 6;

/**
 * Spotify returns at most 10 tracks per request and the content filter drops some of them, so keep
 * paging until `target` tracks survive, Spotify runs out, or `maxPages` requests were made. The next
 * offset follows what was actually returned; a page with no new tracks also ends the search.
 */
export async function collectFilteredSpotifyTracks(params: {
  searchPage: (offset: number, limit: number) => Promise<SpotifyTrack[]>;
  filterTracks: (tracks: SpotifyTrack[]) => Promise<SpotifyTrack[]>;
  target?: number;
  pageSize?: number;
  maxPages?: number;
}): Promise<SpotifyTrack[]> {
  const target = params.target ?? SPOTIFY_SEARCH_TARGET_RESULTS;
  const pageSize = params.pageSize ?? SPOTIFY_SEARCH_PAGE_SIZE;
  const maxPages = params.maxPages ?? SPOTIFY_SEARCH_MAX_PAGES;
  const kept: SpotifyTrack[] = [];
  const seen = new Set<string>();
  let offset = 0;
  for (let page = 0; page < maxPages && kept.length < target; page += 1) {
    const tracks = await params.searchPage(offset, pageSize);
    if (!tracks.length) break;
    const fresh = tracks.filter((track) => !seen.has(track.spotify_uri));
    if (!fresh.length) break;
    fresh.forEach((track) => seen.add(track.spotify_uri));
    kept.push(...await params.filterTracks(fresh));
    offset += tracks.length;
  }
  return kept.slice(0, target);
}

export class CatalogService {
  private readonly contentFilter: CatalogContentFilter;

  constructor(private readonly repository: CatalogRepository, private readonly spotify: SpotifyCatalogProvider & CatalogTrackSearch, lyrics?: LyricsProvider, lyricsClassifier?: LyricsProfanityClassifier) {
    this.contentFilter = new CatalogContentFilter(repository, lyrics, lyricsClassifier);
  }

  async listSongs(input: { search?: string; page: number }) {
    const offset = (input.page - 1) * LOCAL_CATALOG_PAGE_SIZE;
    const localSongs = await this.repository.listLocalSongs({ search: input.search, offset, limit: LOCAL_CATALOG_PAGE_SIZE });
    if (!input.search) return { items: localSongs.map(toLocalCatalogDto) };

    let tracks: SpotifyTrack[] = [];
    try {
      // Search runs only the instant checks; lyrics are prefetched so POST /queue finds them cached.
      tracks = await collectFilteredSpotifyTracks({
        searchPage: (pageOffset, pageSize) => this.spotify.searchTracks(input.search!, 'TR', pageSize, pageOffset),
        filterTracks: (candidates) => this.filter(candidates, false),
      });
      void this.contentFilter.prefetchLyrics(tracks);
    } catch {
      // Preserve local catalog availability while Spotify is unavailable.
    }
    return {
      items: [
        ...tracks.map(toSpotifyCatalogDto),
        ...localSongs.filter((song) => song.visibility === 'public').map(toLocalCatalogDto),
      ],
    };
  }

  getTrackByUri(uri: string): Promise<SpotifyTrack> {
    return this.spotify.getTrackByUri(uri, 'TR');
  }

  /** Full queue-time check (including lyrics) with the legacy rejection reason. */
  async checkSpotifyTrack(track: SpotifyTrack): Promise<ContentFilterDecision> {
    const [decision] = await this.contentFilter.evaluate([track], { includeLyrics: true });
    return decision ?? { allowed: true };
  }

  async canQueueSpotifyTrack(track: SpotifyTrack) {
    return (await this.checkSpotifyTrack(track)).allowed;
  }

  filterSpotifyTracks(tracks: SpotifyTrack[]) {
    return this.filter(tracks, true);
  }

  private async filter(tracks: SpotifyTrack[], includeLyrics: boolean) {
    const decisions = await this.contentFilter.evaluate(tracks, { includeLyrics });
    return tracks.filter((_, index) => decisions[index]?.allowed);
  }
}
