import { describe, expect, it, vi } from 'vitest';
import type { AddSongResult, JukeboxRepository, QueueItemRow } from './ports/jukebox.repository.js';
import type { SpotifyCatalogProvider, SpotifyTrack } from '../integrations/spotify/ports/spotify-catalog.port.js';
import type { Clock } from '../../core/ports/clock.port.js';
import { ServiceUnavailableError } from '../../core/errors/app-error.js';
import { JukeboxService, SPOTIFY_PLAYBACK_START_GRACE_MS } from './jukebox.service.js';

const DEVICE = 'device-id';
const URI = 'spotify:track:aaaaaaaaaaaaaaaaaaaaaa';
const track: SpotifyTrack = { spotify_uri: URI, spotify_id: 'aaaaaaaaaaaaaaaaaaaaaa', title: 'Track', artist: 'Artist', artist_id: 'artist', album: 'Album', cover_url: '', duration_ms: 180_000, explicit: false, popularity: 60 };
const row: QueueItemRow = { id: 'queue-1', device_id: DEVICE, song_id: 'song-1', added_by: 'user-1', queue_reason: 'user', autoplay_radio_profile_id: null, status: 'pending', priority_score: '0', upvotes: 0, downvotes: 0, position: null, added_at: null, played_at: null, started_at: null };
const created: AddSongResult = { kind: 'created', item: row, songId: 'song-1', sourceType: 'spotify', spotifyUri: URI };

function events() {
  return { queueUpdated: vi.fn(), songSkipped: vi.fn(), songRejected: vi.fn(), forceLogout: vi.fn(), kioskHeartbeat: vi.fn(), playbackProgress: vi.fn() };
}

function createService(repository: Partial<JukeboxRepository>, options: { admission?: Record<string, unknown>; clock?: Clock; spotify?: Partial<SpotifyCatalogProvider> } = {}) {
  const emitted = events();
  const base = { readQueue: vi.fn().mockResolvedValue({ rows: [], currentSong: null }) };
  const admission = { canQueueSpotifyTrack: vi.fn().mockResolvedValue(true), ...options.admission };
  const spotify = { getTrackByUri: vi.fn().mockResolvedValue(track), ...options.spotify } as unknown as SpotifyCatalogProvider;
  const service = new JukeboxService({ ...base, ...repository } as unknown as JukeboxRepository, spotify, admission as never, options.clock ?? { now: () => new Date() }, emitted);
  return { service, emitted, admission, spotify };
}

describe('POST /queue parity', () => {
  it('requires a device session before resolving Spotify tracks', async () => {
    const { service, spotify } = createService({ getQueueWriter: vi.fn().mockResolvedValue({ kind: 'no_session' }) });
    await expect(service.addSong({ deviceId: DEVICE, userId: 'user-1', spotifyUri: URI })).resolves.toEqual({ kind: 'forbidden' });
    expect(spotify.getTrackByUri).not.toHaveBeenCalled();
  });

  it('returns the content-filter reason for members and skips the filter for administrators', async () => {
    const addSong = vi.fn().mockResolvedValue({ kind: 'duplicate' });
    const checkSpotifyTrack = vi.fn().mockResolvedValue({ allowed: false, reason: 'Track is marked as explicit by Spotify' });
    const member = createService({ getQueueWriter: vi.fn().mockResolvedValue({ kind: 'ok', role: 'user', isGuest: false }), addSong }, { admission: { checkSpotifyTrack } });
    await expect(member.service.addSong({ deviceId: DEVICE, userId: 'user-1', spotifyUri: URI })).resolves.toEqual({ kind: 'rejected', reason: 'Track is marked as explicit by Spotify' });
    expect(addSong).not.toHaveBeenCalled();

    const admin = createService({ getQueueWriter: vi.fn().mockResolvedValue({ kind: 'ok', role: 'admin', isGuest: false }), addSong }, { admission: { checkSpotifyTrack } });
    await admin.service.addSong({ deviceId: DEVICE, userId: 'admin-1', spotifyUri: URI });
    expect(addSong).toHaveBeenCalledWith(expect.objectContaining({ spotifyTrack: track }));
  });

  it('starts a Spotify item immediately when it is the only pending item and nothing plays', async () => {
    const repository = {
      getQueueWriter: vi.fn().mockResolvedValue({ kind: 'ok', role: 'user', isGuest: false }),
      addSong: vi.fn().mockResolvedValue(created),
      getSpotifyAutoStartContext: vi.fn().mockResolvedValue({ hasPlaying: false, currentSongId: null, pendingCount: 1, targetDeviceId: 'connect-id', targetIsActive: true }),
      startRecoveredTrack: vi.fn().mockResolvedValue(true),
    };
    const { service } = createService(repository);
    const playback = { play: vi.fn().mockResolvedValue(undefined) };
    service.setPlaybackProvider(playback as never);

    const result = await service.addSong({ deviceId: DEVICE, userId: 'user-1', spotifyUri: URI });

    expect(playback.play).toHaveBeenCalledWith(DEVICE, { provider: 'spotify', uri: URI });
    expect(repository.startRecoveredTrack).toHaveBeenCalledWith(DEVICE, 'queue-1', 'song-1');
    expect(result).toEqual({ kind: 'created', item: { ...row, status: 'playing' }, autoStarted: true });
  });

  it('leaves the item pending when another track is playing', async () => {
    const { service } = createService({
      getQueueWriter: vi.fn().mockResolvedValue({ kind: 'ok', role: 'user', isGuest: false }),
      addSong: vi.fn().mockResolvedValue(created),
      getSpotifyAutoStartContext: vi.fn().mockResolvedValue({ hasPlaying: true, currentSongId: 'other', pendingCount: 1, targetDeviceId: 'connect-id', targetIsActive: true }),
    });
    const playback = { play: vi.fn() };
    service.setPlaybackProvider(playback as never);
    await expect(service.addSong({ deviceId: DEVICE, userId: 'user-1', spotifyUri: URI })).resolves.toMatchObject({ autoStarted: false, item: { status: 'pending' } });
    expect(playback.play).not.toHaveBeenCalled();
  });
});

describe('POST /vote parity', () => {
  it('emits song_rejected for a pending item and song_skipped for the playing item', async () => {
    const voted = { kind: 'voted' as const, upvotes: 0, downvotes: 5, score: -5, deviceId: DEVICE, userVote: -1, skipped: true };
    const pending = createService({ vote: vi.fn().mockResolvedValue({ ...voted, playing: false }) });
    await pending.service.vote({ userId: 'u', deviceId: DEVICE, queueItemId: 'queue-1', vote: -1 });
    expect(pending.emitted.songRejected).toHaveBeenCalledWith(DEVICE, 'queue-1');
    expect(pending.emitted.songSkipped).not.toHaveBeenCalled();

    const playing = createService({ vote: vi.fn().mockResolvedValue({ ...voted, playing: true }) });
    await playing.service.vote({ userId: 'u', deviceId: DEVICE, queueItemId: 'queue-1', vote: -1 });
    expect(playing.emitted.songSkipped).toHaveBeenCalledWith(DEVICE, 'queue-1');
    expect(playing.emitted.songRejected).not.toHaveBeenCalled();
  });
});

describe('kiosk now-playing and autoplay parity', () => {
  it('dispatches Spotify tracks to the kiosk playback target before recording them', async () => {
    const repository = {
      resolveNowPlayingSong: vi.fn().mockResolvedValue({ songId: 'song-1', sourceType: 'spotify', spotifyUri: URI }),
      updateNowPlaying: vi.fn().mockResolvedValue('updated'),
    };
    const { service } = createService(repository);
    const playback = { play: vi.fn().mockRejectedValue(new ServiceUnavailableError('No target', 'SPOTIFY_DEVICE_REQUIRED')) };
    service.setPlaybackProvider(playback as never);

    await service.updateNowPlaying({ deviceId: DEVICE, credential: 'secret', songId: 'queue-1' });

    expect(playback.play).toHaveBeenCalledWith(DEVICE, { provider: 'spotify', uri: URI });
    expect(repository.updateNowPlaying).toHaveBeenCalledWith({ deviceId: DEVICE, credential: 'secret', songId: 'queue-1' });
  });

  it('surfaces missing Spotify authorization so the kiosk shows its setup overlay', async () => {
    const repository = { resolveNowPlayingSong: vi.fn().mockResolvedValue({ songId: 'song-1', sourceType: 'spotify', spotifyUri: URI }), updateNowPlaying: vi.fn() };
    const { service } = createService(repository);
    service.setPlaybackProvider({ play: vi.fn().mockRejectedValue(new ServiceUnavailableError('Spotify authorization is required for this kiosk', 'SPOTIFY_AUTH_REQUIRED')) } as never);
    await expect(service.updateNowPlaying({ deviceId: DEVICE, credential: 'secret', songId: 'song-1' })).rejects.toMatchObject({ statusCode: 503, message: 'Spotify bağlantısı gerekli' });
    expect(repository.updateNowPlaying).not.toHaveBeenCalled();
  });

  it('reports a non-empty queue instead of queueing autoplay', async () => {
    const repository = { getAutoplayConfig: vi.fn().mockResolvedValue({ radioProfileId: null, playlistUri: null }), hasPendingItems: vi.fn().mockResolvedValue(true), enqueueLocalAutoplay: vi.fn() };
    const { service } = createService(repository);
    await expect(service.triggerAutoplay({ deviceId: DEVICE, credential: 'secret' })).resolves.toEqual({ kind: 'already_queued' });
    expect(repository.enqueueLocalAutoplay).not.toHaveBeenCalled();
  });

  it('filters autoplay playlists through the full catalog content filter', async () => {
    const enqueueAutoplay = vi.fn().mockResolvedValue({ kind: 'queued', title: 'Track' });
    const filterSpotifyTracks = vi.fn(async (tracks: SpotifyTrack[]) => tracks.slice(1));
    const second = { ...track, spotify_uri: 'spotify:track:bbbbbbbbbbbbbbbbbbbbbb' };
    const { service } = createService(
      { getAutoplayConfig: vi.fn().mockResolvedValue({ radioProfileId: 'profile', playlistUri: 'spotify:playlist:1234567890123456789012' }), hasPendingItems: vi.fn().mockResolvedValue(false), enqueueAutoplay },
      { admission: { filterSpotifyTracks }, spotify: { getPlaylistTracks: vi.fn().mockResolvedValue([track, second]) } },
    );
    await service.triggerAutoplay({ deviceId: DEVICE, credential: 'secret' });
    expect(enqueueAutoplay).toHaveBeenCalledWith(expect.objectContaining({ tracks: [second] }));
  });

  it('replaces pending autoplay without a kiosk credential after a device playlist change', async () => {
    const repository = {
      removePendingAutoplay: vi.fn().mockResolvedValue(undefined),
      getAutoplayConfig: vi.fn().mockResolvedValue({ radioProfileId: null, playlistUri: null }),
      hasPendingItems: vi.fn().mockResolvedValue(false),
      enqueueLocalAutoplay: vi.fn().mockResolvedValue({ kind: 'queued', title: 'Local' }),
    };
    const { service, emitted } = createService(repository);
    await service.playbackConfigChanged(DEVICE, { refreshAutoplay: true });
    expect(repository.removePendingAutoplay).toHaveBeenCalledWith(DEVICE);
    expect(repository.getAutoplayConfig).toHaveBeenCalledWith({ deviceId: DEVICE, credential: null });
    expect(emitted.queueUpdated).toHaveBeenCalled();
  });

  it('always tells the kiosk to advance on an admin skip', async () => {
    const { service, emitted } = createService({ adminSkip: vi.fn().mockResolvedValue({ found: true, queueItemId: null }) });
    await service.adminSkip(DEVICE);
    expect(emitted.songSkipped).toHaveBeenCalledWith(DEVICE, '');
  });
});

describe('Spotify recovery parity', () => {
  const context = { currentSong: { sourceType: 'spotify', spotifyUri: URI, durationMs: 180_000 }, targetDeviceId: 'connect-id', targetIsActive: true };

  it('does not recover a track inside the persisted started_at grace period', async () => {
    const now = 1_000_000;
    const repository = {
      updateKioskHeartbeat: vi.fn().mockResolvedValue(true),
      getSpotifyRecoveryContext: vi.fn().mockResolvedValue({ ...context, currentStartedAt: new Date(now - SPOTIFY_PLAYBACK_START_GRACE_MS + 1_000) }),
      finishCurrentTrack: vi.fn(),
    };
    const { service } = createService(repository, { clock: { now: () => new Date(now) } });
    const playback = { getState: vi.fn().mockResolvedValue(null), play: vi.fn() };
    service.setPlaybackProvider(playback as never);
    await service.kioskHeartbeat({ deviceId: DEVICE, credential: 'secret' });
    expect(playback.getState).not.toHaveBeenCalled();
    expect(repository.finishCurrentTrack).not.toHaveBeenCalled();
  });

  it('recovers when Spotify moved to another track even while paused mid-song', async () => {
    const repository = {
      updateKioskHeartbeat: vi.fn().mockResolvedValue(true),
      getSpotifyRecoveryContext: vi.fn().mockResolvedValue(context),
      finishCurrentTrack: vi.fn().mockResolvedValue(undefined),
      getNextPendingTrack: vi.fn().mockResolvedValue(null),
      getAutoplayConfig: vi.fn().mockResolvedValue({ radioProfileId: null, playlistUri: null }),
      hasPendingItems: vi.fn().mockResolvedValue(false),
      enqueueLocalAutoplay: vi.fn().mockResolvedValue({ kind: 'empty' }),
    };
    const { service } = createService(repository);
    service.setPlaybackProvider({ getState: vi.fn().mockResolvedValue({ deviceId: 'connect-id', isPlaying: false, progressMs: 60_000, itemUri: 'spotify:track:cccccccccccccccccccccc' }), play: vi.fn() } as never);
    await service.kioskHeartbeat({ deviceId: DEVICE, credential: 'secret' });
    expect(repository.finishCurrentTrack).toHaveBeenCalledWith(DEVICE);
  });
});

describe('GET /kiosk/recent/:deviceId', () => {
  it('requires a session or kiosk credential and never trusts the admin role alone', async () => {
    const repository = { canReadQueue: vi.fn().mockResolvedValue(false), listRecentPlays: vi.fn() };
    const { service } = createService(repository);
    await expect(service.getRecentPlays({ deviceId: DEVICE, userId: 'admin' })).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(repository.canReadQueue).toHaveBeenCalledWith({ deviceId: DEVICE, userId: 'admin', isAdmin: false });
    expect(repository.listRecentPlays).not.toHaveBeenCalled();
  });

  it('returns the recent plays for a kiosk', async () => {
    const plays = [{ title: 'Song', artist: 'Artist', cover_url: null, added_by_name: 'Ada', played_at: new Date(0) }];
    const { service } = createService({ canReadQueue: vi.fn().mockResolvedValue(true), listRecentPlays: vi.fn().mockResolvedValue(plays) });
    await expect(service.getRecentPlays({ deviceId: DEVICE, kioskCredential: 'secret' })).resolves.toEqual(plays);
  });
});
