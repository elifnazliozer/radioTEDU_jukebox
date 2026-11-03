import type { SpotifyTrack } from '../../integrations/spotify/ports/spotify-catalog.port.js';

export interface QueueItemRecord {
  id: string;
  song_id: string;
  status: string;
  queue_reason: string | null;
  title: string;
  artist: string | null;
  cover_url: string | null;
  duration_ms: number | null;
  spotify_uri: string | null;
  spotify_id: string | null;
  source_type: string | null;
  file_url: string | null;
  asset_role: string | null;
  added_by_name: string | null;
  user_vote?: number | null;
  [key: string]: unknown;
}

export type QueueSongFallback = Omit<QueueItemRecord, 'queue_reason' | 'added_by_name' | 'user_vote'>;

/** The stored queue_items row returned by POST /queue (legacy `RETURNING *`). */
export interface QueueItemRow {
  id: string;
  device_id: string;
  song_id: string;
  added_by: string;
  queue_reason: string;
  autoplay_radio_profile_id: string | null;
  status: string;
  priority_score: string;
  upvotes: number;
  downvotes: number;
  position: number | null;
  added_at: Date | null;
  played_at: Date | null;
  started_at: Date | null;
}

export interface RecentPlay {
  title: string;
  artist: string;
  cover_url: string | null;
  added_by_name: string | null;
  played_at: Date | null;
}

export type QueueWriter = { kind: 'ok'; role: string; isGuest: boolean } | { kind: 'no_session' } | { kind: 'user_not_found' };

export type AddSongResult =
  | { kind: 'created'; item: QueueItemRow; songId: string; sourceType: 'spotify' | 'local'; spotifyUri: string | null }
  | { kind: 'member_quota'; resetsAt: Date }
  | { kind: 'forbidden' | 'not_found' | 'song_not_found' | 'user_not_found' | 'hidden' | 'duplicate' | 'guest_limit' | 'fingerprint_required' | 'moderated' | 'recently_played' };

export type VoteResult =
  | { kind: 'voted'; upvotes: number; downvotes: number; score: number; deviceId: string; userVote: number; skipped: boolean; playing: boolean }
  | { kind: 'direct'; scoreDelta: number }
  | { kind: 'not_found' | 'forbidden' | 'user_not_found' | 'supervote_guest' | 'supervote_used' };

export type NowPlayingSong = { songId: string; sourceType: string | null; spotifyUri: string | null };

/** `credential: null` marks an internal system call (device settings change); HTTP callers always pass the kiosk credential. */
export type AutoplayAccess = { deviceId: string; credential: string | null };

export interface JukeboxRepository {
  connectDevice(input: { deviceCode: string; userId?: string }): Promise<{ id: string; device_code: string; name: string; location: string | null; is_active: boolean; current_song_id: string | null; last_heartbeat: Date | null; created_at: Date } | null>;
  disconnectDevice(input: { deviceId: string; userId: string }): Promise<void>;
  canReadQueue(input: { deviceId: string; userId?: string; isAdmin: boolean; kioskCredential?: string }): Promise<boolean>;
  readQueue(deviceId: string, userId?: string): Promise<{ rows: QueueItemRecord[]; currentSong: QueueSongFallback | null }>;
  listRecentPlays(deviceId: string): Promise<RecentPlay[]>;
  updateKioskHeartbeat(input: { deviceId: string; credential: string }): Promise<boolean>;
  getSpotifyRecoveryContext(deviceId: string): Promise<{ currentSong: { sourceType: string | null; spotifyUri: string | null; durationMs: number | null } | null; currentStartedAt?: Date | null; targetDeviceId: string | null; targetIsActive: boolean } | null>;
  getSpotifyAutoStartContext(deviceId: string): Promise<{ hasPlaying: boolean; currentSongId: string | null; pendingCount: number; targetDeviceId: string | null; targetIsActive: boolean } | null>;
  finishCurrentTrack(deviceId: string): Promise<void>;
  getNextPendingTrack(deviceId: string): Promise<{ id: string; songId: string; sourceType: string | null; spotifyUri: string | null } | null>;
  /** Marks a pending item playing (other playing items become played) and points the device at its song. */
  startRecoveredTrack(deviceId: string, queueItemId: string, songId: string): Promise<boolean>;
  resolveNowPlayingSong(input: { deviceId: string; credential: string; songId: string }): Promise<NowPlayingSong | 'unauthorized' | 'not_found'>;
  updateNowPlaying(input: { deviceId: string; credential: string; songId: string | null }): Promise<'updated' | 'unauthorized' | 'not_found'>;
  adminSkip(deviceId: string): Promise<{ found: boolean; queueItemId: string | null }>;
  getAutoplayConfig(input: AutoplayAccess): Promise<{ radioProfileId: string | null; playlistUri: string | null } | null>;
  hasPendingItems(deviceId: string): Promise<boolean>;
  removePendingAutoplay(deviceId: string): Promise<void>;
  enqueueAutoplay(input: AutoplayAccess & { radioProfileId: string | null; tracks: SpotifyTrack[] }): Promise<{ kind: 'queued'; title: string } | { kind: 'already_queued' | 'unauthorized' | 'unconfigured' | 'empty' }>;
  enqueueLocalAutoplay(input: AutoplayAccess & { radioProfileId: string | null }): Promise<{ kind: 'queued'; title: string } | { kind: 'already_queued' | 'unauthorized' | 'empty' }>;
  getQueueWriter(input: { deviceId: string; userId: string }): Promise<QueueWriter>;
  addSong(input: { deviceId: string; userId: string; songId?: string; spotifyTrack?: SpotifyTrack; guestFingerprint?: string }): Promise<AddSongResult>;
  vote(input: { userId: string; deviceId: string; queueItemId?: string; songId?: string; vote: -1 | 1; isSuper?: boolean }): Promise<VoteResult>;
}
