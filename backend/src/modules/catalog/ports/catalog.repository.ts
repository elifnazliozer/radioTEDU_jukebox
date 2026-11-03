import type { SpotifyTrack } from '../../integrations/spotify/ports/spotify-catalog.port.js';

export interface LocalCatalogSong {
  id: string;
  sourceType: string;
  visibility: string;
  assetRole: string;
  spotifyUri: string | null;
  spotifyId: string | null;
  title: string;
  artist: string;
  artistId: string | null;
  album: string | null;
  coverUrl: string | null;
  durationMs: number | null;
  durationSeconds: number | null;
  isExplicit: boolean | null;
  isBlocked: boolean | null;
  fileUrl: string | null;
  playCount: number | null;
  isActive: boolean | null;
}

export interface CatalogModerationSnapshot {
  blockedSpotifyIds: Set<string>;
  blockedArtistIds: Set<string>;
  blockedArtistNames: Set<string>;
  blockedKeywords: string[];
}

export interface ContentFilterSettings {
  lyrics_filter_enabled: boolean;
  block_unverified_obscure_tracks: boolean;
  min_popularity_without_lyrics: number;
}

export interface CatalogRepository {
  listLocalSongs(input: { search?: string; offset: number; limit: number }): Promise<LocalCatalogSong[]>;
  loadModerationSnapshot(): Promise<CatalogModerationSnapshot>;
  loadContentFilterSettings(): Promise<ContentFilterSettings>;
}

/** Spotify search with an optional result offset, used to page past tracks the content filter drops. */
export interface CatalogTrackSearch {
  searchTracks(query: string, market: string, limit: number, offset?: number): Promise<SpotifyTrack[]>;
}
