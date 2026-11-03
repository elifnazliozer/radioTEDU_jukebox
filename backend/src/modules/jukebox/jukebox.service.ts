import { AppError, ForbiddenError, NotFoundError, ServiceUnavailableError } from '../../core/errors/app-error.js';
import type { SpotifyCatalogProvider } from '../integrations/spotify/ports/spotify-catalog.port.js';
import type { SpotifyTrack } from '../integrations/spotify/ports/spotify-catalog.port.js';
import type { AddSongResult, JukeboxRepository } from './ports/jukebox.repository.js';
import { noJukeboxEvents, type JukeboxEvents } from './ports/jukebox-events.port.js';
import type { CatalogAdmission } from './ports/catalog-admission.port.js';
import { toQueueStateDto } from './jukebox.dto.js';
import type { PlaybackProvider } from '../integrations/spotify/ports/playback-provider.port.js';
import type { Clock } from '../../core/ports/clock.port.js';

/** Spotify keeps reporting the previous track for a few seconds after a play command. */
export const SPOTIFY_PLAYBACK_START_GRACE_MS = 15_000;
const AUTOPLAY_PLAYLIST_LIMIT = 50;

export class SessionRequiredError extends AppError {
  constructor(message = 'An active device session is required') {
    super(message, 403, 'SESSION_REQUIRED');
  }
}

/** Spotify authorization problems the kiosk must surface (setup overlay) instead of silently continuing. */
function spotifyAuthSetupMessage(error: unknown) {
  if (!(error instanceof AppError)) return null;
  if (error.code === 'SPOTIFY_AUTH_REQUIRED') return 'Spotify bağlantısı gerekli';
  if (error.code === 'SPOTIFY_SCOPE_REQUIRED') return 'Spotify yetkileri eksik';
  return null;
}

export type AddSongOutcome =
  | Exclude<AddSongResult, { kind: 'created' }>
  | { kind: 'created'; item: Extract<AddSongResult, { kind: 'created' }>['item']; autoStarted: boolean }
  | { kind: 'rejected'; reason: string };

export class JukeboxService {
  private playback: PlaybackProvider | undefined;
  private readonly recoveryChecks = new Map<string, number>();

  constructor(private readonly repository: JukeboxRepository, private readonly spotify: SpotifyCatalogProvider, private readonly catalogAdmission: CatalogAdmission, private readonly clock: Clock, private readonly events: JukeboxEvents = noJukeboxEvents) {}

  setPlaybackProvider(provider: PlaybackProvider) { this.playback = provider; }

  canReadQueue(input: { deviceId: string; userId?: string; isAdmin: boolean; kioskCredential?: string }) {
    return this.repository.canReadQueue({ ...input, isAdmin: false });
  }

  private async publishQueueUpdated(deviceId: string) {
    try {
      const state = this.repository.readQueue(deviceId).then((queue) => toQueueStateDto(queue.rows, queue.currentSong));
      this.events.queueUpdated(deviceId, await state);
    } catch { /* Realtime delivery must not fail the committed API operation. */ }
  }

  async getQueue(input: { deviceId: string; userId?: string; isAdmin: boolean; kioskCredential?: string }) {
    // Queue reads require a device session or its kiosk credential, even for administrator accounts.
    const allowed = await this.canReadQueue(input);
    if (!allowed) throw new SessionRequiredError();
    const state = await this.repository.readQueue(input.deviceId, input.userId);
    return toQueueStateDto(state.rows, state.currentSong);
  }

  /** Last five completed music tracks for the kiosk idle screen. */
  async getRecentPlays(input: { deviceId: string; userId?: string; kioskCredential?: string }) {
    if (!await this.canReadQueue({ ...input, isAdmin: false })) throw new SessionRequiredError();
    return this.repository.listRecentPlays(input.deviceId);
  }

  async connect(input: { deviceCode: string; userId?: string }) {
    const device = await this.repository.connectDevice(input);
    if (!device) return null;
    const queue = input.userId
      ? await this.getQueue({ deviceId: device.id, userId: input.userId, isAdmin: false })
      : { now_playing: null, queue: [] };
    return { device, queue };
  }

  disconnect(input: { deviceId: string; userId: string }) {
    return this.repository.disconnectDevice(input);
  }

  async addSong(input: { deviceId: string; userId: string; songId?: string; spotifyUri?: string; guestFingerprint?: string }): Promise<AddSongOutcome> {
    const writer = await this.repository.getQueueWriter({ deviceId: input.deviceId, userId: input.userId });
    if (writer.kind === 'no_session') return { kind: 'forbidden' };
    if (writer.kind === 'user_not_found') return { kind: 'user_not_found' };

    let result: AddSongResult;
    if (input.songId) {
      result = await this.repository.addSong({ deviceId: input.deviceId, userId: input.userId, songId: input.songId, guestFingerprint: input.guestFingerprint });
    } else {
      let track: SpotifyTrack;
      try { track = await this.spotify.getTrackByUri(input.spotifyUri!, 'TR'); }
      catch (error) { throw new ServiceUnavailableError('Spotify catalog is unavailable', 'SPOTIFY_UNAVAILABLE', { cause: error }); }
      // Administrators bypass the content filter, as in legacy.
      if (writer.role !== 'admin') {
        const decision = this.catalogAdmission.checkSpotifyTrack
          ? await this.catalogAdmission.checkSpotifyTrack(track)
          : { allowed: await this.catalogAdmission.canQueueSpotifyTrack(track) };
        if (!decision.allowed) return decision.reason ? { kind: 'rejected', reason: decision.reason } : { kind: 'moderated' };
      }
      result = await this.repository.addSong({ deviceId: input.deviceId, userId: input.userId, spotifyTrack: track, guestFingerprint: input.guestFingerprint });
    }
    if (result.kind !== 'created') return result;

    const autoStarted = await this.autoStartSpotifyItem(input.deviceId, result);
    // Broadcast without holding up the requester; the snapshot is rebuilt from the database.
    void this.publishQueueUpdated(input.deviceId);
    return { kind: 'created', item: { ...result.item, status: autoStarted ? 'playing' : result.item.status }, autoStarted };
  }

  /** Starts a Spotify item immediately when it is the only pending item and nothing is playing. */
  private async autoStartSpotifyItem(deviceId: string, created: Extract<AddSongResult, { kind: 'created' }>) {
    if (!this.playback || created.sourceType !== 'spotify' || !created.spotifyUri) return false;
    try {
      const context = await this.repository.getSpotifyAutoStartContext(deviceId);
      if (!context || context.hasPlaying || context.currentSongId || context.pendingCount !== 1 || !context.targetIsActive || !context.targetDeviceId) return false;
      await this.playback.play(deviceId, { provider: 'spotify', uri: created.spotifyUri });
      if (!await this.repository.startRecoveredTrack(deviceId, created.item.id, created.songId)) return false;
      return true;
    } catch {
      // Deferred to the kiosk client, which starts the track when it sees the queue.
      return false;
    }
  }

  async vote(input: { userId: string; deviceId: string; queueItemId?: string; songId?: string; vote: -1 | 1; isSuper?: boolean }) {
    const result = await this.repository.vote(input);
    if (result.kind === 'voted') {
      if (result.skipped && input.queueItemId) {
        if (result.playing) this.events.songSkipped(input.deviceId, input.queueItemId);
        else this.events.songRejected(input.deviceId, input.queueItemId);
      }
      await this.publishQueueUpdated(input.deviceId);
    }
    return result;
  }

  async kioskHeartbeat(input: { deviceId: string; credential: string }) {
    if (!await this.repository.updateKioskHeartbeat(input)) throw new ForbiddenError('Invalid or expired kiosk credential');
    await this.recoverStoppedSpotifyPlayback(input);
  }

  private async recoverStoppedSpotifyPlayback(input: { deviceId: string; credential: string }) {
    const now = this.clock.now().getTime();
    const lastCheck = this.recoveryChecks.get(input.deviceId) ?? 0;
    if (!this.playback || now - lastCheck < 20_000) return;
    this.recoveryChecks.set(input.deviceId, now);
    try {
      const context = await this.repository.getSpotifyRecoveryContext(input.deviceId);
      if (!context?.targetIsActive || !context.targetDeviceId) return;
      const current = context.currentSong;
      if (current && (current.sourceType !== 'spotify' || !current.spotifyUri)) return;
      // Persisted queue_items.started_at, as in legacy, so the grace period survives restarts.
      const startedAt = context.currentStartedAt?.getTime();
      if (current && startedAt !== undefined && Number.isFinite(startedAt) && now - startedAt < SPOTIFY_PLAYBACK_START_GRACE_MS) return;
      const state = await this.playback.getState(input.deviceId);
      if (!current && state?.isPlaying) return;
      if (current && state) {
        if (state.deviceId && state.deviceId !== context.targetDeviceId) return;
        // Spotify moving to another track means the jukebox song finished.
        const movedAway = Boolean(state.itemUri && state.itemUri !== current.spotifyUri);
        if (!movedAway) {
          if (state.isPlaying) return;
          const nearEnd = current.durationMs === null ? 0 : Math.max(0, current.durationMs - 1_500);
          if (typeof state.progressMs !== 'number' || (state.progressMs > 1_500 && state.progressMs < nearEnd)) return;
        }
      }

      if (current) await this.repository.finishCurrentTrack(input.deviceId);
      let next = await this.repository.getNextPendingTrack(input.deviceId);
      if (!next) {
        await this.triggerAutoplay(input);
        next = await this.repository.getNextPendingTrack(input.deviceId);
      }
      if (!next) {
        await this.publishQueueUpdated(input.deviceId);
        return;
      }
      if (next.sourceType === 'spotify' && next.spotifyUri) {
        await this.playback.play(input.deviceId, { provider: 'spotify', uri: next.spotifyUri });
      }
      if (await this.repository.startRecoveredTrack(input.deviceId, next.id, next.songId)) await this.publishQueueUpdated(input.deviceId);
    } catch {
      // Spotify may be offline or unauthorized; heartbeat and kiosk connectivity must continue.
    }
  }

  /**
   * Kiosk report of the track it is playing (or `null` when it stopped). Spotify tracks are dispatched
   * to the kiosk's Spotify Connect target first, as in legacy; Spotify authorization problems are surfaced.
   */
  async updateNowPlaying(input: { deviceId: string; credential: string; songId: string | null }) {
    if (input.songId !== null) {
      const song = await this.repository.resolveNowPlayingSong({ deviceId: input.deviceId, credential: input.credential, songId: input.songId });
      if (song === 'unauthorized') throw new ForbiddenError('Invalid or expired kiosk credential');
      if (song === 'not_found') throw new NotFoundError('Song not found');
      if (song.sourceType === 'spotify' && song.spotifyUri && this.playback) {
        try {
          await this.playback.play(input.deviceId, { provider: 'spotify', uri: song.spotifyUri });
        } catch (error) {
          const setupMessage = spotifyAuthSetupMessage(error);
          if (setupMessage) throw new ServiceUnavailableError(setupMessage, 'SPOTIFY_AUTH_REQUIRED', { cause: error });
          // Without a reachable Spotify target the jukebox state still advances.
        }
      }
    }
    const result = await this.repository.updateNowPlaying(input);
    if (result === 'unauthorized') throw new ForbiddenError('Invalid or expired kiosk credential');
    if (result === 'not_found') throw new NotFoundError('Song not found');
    await this.publishQueueUpdated(input.deviceId);
  }

  async adminSkip(deviceId: string) {
    const result = await this.repository.adminSkip(deviceId);
    if (!result.found) throw new NotFoundError('Device not found');
    // Legacy always tells the kiosk to advance, even when nothing was marked playing.
    this.events.songSkipped(deviceId, result.queueItemId ?? '');
    await this.publishQueueUpdated(deviceId);
    return { deviceId, queueItemId: result.queueItemId };
  }

  /**
   * Kiosk 80%-rule / empty-queue autoplay. Returns `already_queued` when anything is pending.
   * `credential: null` is the internal path used after a device's playlist settings change.
   */
  async triggerAutoplay(input: { deviceId: string; credential: string | null }) {
    const config = await this.repository.getAutoplayConfig(input);
    if (!config) throw new ForbiddenError('Invalid or expired kiosk credential');
    if (await this.repository.hasPendingItems(input.deviceId)) return { kind: 'already_queued' as const };
    const localFallback = async () => this.repository.enqueueLocalAutoplay({ ...input, radioProfileId: config.radioProfileId });
    if (!config.playlistUri) {
      const fallback = await localFallback();
      if (fallback.kind === 'queued') await this.publishQueueUpdated(input.deviceId);
      return fallback.kind === 'empty' ? { kind: 'unconfigured' as const } : fallback;
    }
    let tracks: SpotifyTrack[];
    try {
      tracks = await this.spotify.getPlaylistTracks(config.playlistUri, 'TR', AUTOPLAY_PLAYLIST_LIMIT);
    } catch (error) {
      const fallback = await localFallback();
      if (fallback.kind === 'queued') await this.publishQueueUpdated(input.deviceId);
      if (fallback.kind !== 'empty') return fallback;
      throw new ServiceUnavailableError('Spotify playlist and local fallback are unavailable', 'SPOTIFY_UNAVAILABLE', { cause: error });
    }
    const eligible = await this.filterAutoplayTracks(tracks.filter((track) => !track.explicit));
    if (!eligible.length) {
      const fallback = await localFallback();
      if (fallback.kind === 'queued') await this.publishQueueUpdated(input.deviceId);
      return fallback;
    }
    const result = await this.repository.enqueueAutoplay({ ...input, radioProfileId: config.radioProfileId, tracks: eligible });
    if (result.kind === 'queued') await this.publishQueueUpdated(input.deviceId);
    return result;
  }

  private async filterAutoplayTracks(tracks: SpotifyTrack[]) {
    if (this.catalogAdmission.filterSpotifyTracks) return this.catalogAdmission.filterSpotifyTracks(tracks);
    const eligible: SpotifyTrack[] = [];
    for (const track of tracks) if (await this.catalogAdmission.canQueueSpotifyTrack(track)) eligible.push(track);
    return eligible;
  }

  /** Device playlist/override changed: replace pending autoplay picks with one from the new playlist. */
  async playbackConfigChanged(deviceId: string, input: { refreshAutoplay: boolean }) {
    try {
      if (input.refreshAutoplay) {
        await this.repository.removePendingAutoplay(deviceId);
        await this.triggerAutoplay({ deviceId, credential: null });
      }
    } catch { /* Legacy logs and keeps the committed device update. */ }
    await this.publishQueueUpdated(deviceId);
  }

  /** Spotify playback target changed: clients refresh their view of the device. */
  async playbackTargetChanged(deviceId: string) {
    await this.publishQueueUpdated(deviceId);
  }
}
