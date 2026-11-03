import type { SpotifyTrack } from '../../integrations/spotify/ports/spotify-catalog.port.js';

/** Content policy the jukebox applies to Spotify tracks before queueing them (implemented by the catalog module). */
export interface CatalogAdmission {
  canQueueSpotifyTrack(track: SpotifyTrack): Promise<boolean>;
  /** Full queue-time check with the legacy rejection reason shown to the requester. */
  checkSpotifyTrack?(track: SpotifyTrack): Promise<{ allowed: boolean; reason?: string }>;
  /** Batch filter used for autoplay playlists; falls back to `canQueueSpotifyTrack` per track. */
  filterSpotifyTracks?(tracks: SpotifyTrack[]): Promise<SpotifyTrack[]>;
}
