import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import type { Environment } from '../../../core/config/env.js';
import type { DevicesService } from '../../devices/devices.service.js';
import type { JukeboxService } from '../../jukebox/jukebox.service.js';
import type { LyricsStatusProvider } from './ports/lyrics-provider.port.js';
import type { PlaybackProvider } from './ports/playback-provider.port.js';
import type { SpotifyOAuthService } from './spotify-oauth.service.js';
import { createSpotifyController } from './spotify.controller.js';

const deviceId = '7c0b8a0e-0d8a-4c3e-9a55-3b1f1a2c4d5e';
const environment = { JWT_SECRET: 's'.repeat(32), JWT_ISSUER: 'radiotedu-api', JWT_AUDIENCE: 'radiotedu-client', JWT_ALLOW_LEGACY_TOKENS: false } as Environment;

function makeController(options: { lyrics?: Partial<LyricsStatusProvider>; playback?: Partial<PlaybackProvider>; canRead?: boolean; devices?: Partial<DevicesService> } = {}) {
  const jukebox = { canReadQueue: vi.fn(async () => options.canRead ?? true) } as unknown as JukeboxService;
  return createSpotifyController(
    {} as SpotifyOAuthService,
    (options.playback ?? {}) as PlaybackProvider,
    jukebox,
    (options.devices ?? {}) as DevicesService,
    (options.lyrics ?? {}) as LyricsStatusProvider,
    environment,
  );
}

async function invoke(handler: ReturnType<typeof makeController>['lyrics'], req: Partial<Request>) {
  const res = { json: vi.fn() } as unknown as Response;
  const next = vi.fn();
  await handler({ body: {}, query: {}, params: {}, get: () => undefined, ...req } as unknown as Request, res, next);
  return { json: vi.mocked(res.json).mock.calls[0]?.[0], error: next.mock.calls[0]?.[0] };
}

describe('Spotify controller legacy parity', () => {
  it('answers an lrclib outage with 503 LYRICS_UNAVAILABLE', async () => {
    const getLyricsWithStatus = vi.fn(async () => ({ lyrics: null, unavailable: true }));
    const result = await invoke(makeController({ lyrics: { getLyricsWithStatus } }).lyrics, { query: { title: 'Song', artist: 'Artist', duration: '239' } });

    expect(result.error).toMatchObject({ statusCode: 503, code: 'LYRICS_UNAVAILABLE' });
    expect(getLyricsWithStatus).toHaveBeenCalledWith({ title: 'Song', artist: 'Artist', durationSeconds: 239 });
  });

  it('answers a definite miss with 200 and null data', async () => {
    const result = await invoke(makeController({ lyrics: { getLyricsWithStatus: async () => ({ lyrics: null, unavailable: false }) } }).lyrics, { query: { title: 'Song', artist: 'Artist' } });
    expect(result.json).toEqual({ success: true, data: null, message: 'Lyrics fetched' });
  });

  it('uses SESSION_REQUIRED for playback-state reads without device access', async () => {
    const result = await invoke(makeController({ canRead: false }).playbackState, { params: { deviceId } });
    expect(result.error).toMatchObject({ statusCode: 403, code: 'SESSION_REQUIRED' });
  });

  it('reports Spotify failures in playback-state as no active playback', async () => {
    const playback = { getState: vi.fn(async () => { throw new Error('No Spotify authorization found for device'); }) };
    const result = await invoke(makeController({ playback }).playbackState, { params: { deviceId } });
    expect(result.json).toEqual({ success: true, data: null, message: 'No active playback' });
  });

  it('accepts the kiosk SDK player_state field when registering a playback device', async () => {
    const updateSpotifyPlaybackTarget = vi.fn(async () => ({ id: deviceId }));
    const result = await invoke(makeController({ devices: { updateSpotifyPlaybackTarget } as Partial<DevicesService> }).kioskRegister, {
      body: { device_id: deviceId, device_pwd: 'pwd', spotify_device_id: 'sdk-device', player_name: 'Kiosk', player_state: null },
    });
    expect(result.json).toEqual({ success: true, data: { device: { id: deviceId } }, message: 'Kiosk Spotify device registered' });
    expect(updateSpotifyPlaybackTarget).toHaveBeenCalledWith(deviceId, { spotify_playback_device_id: 'sdk-device', spotify_player_name: 'Kiosk' });
  });

  it('marks the player inactive through DevicesService when the kiosk goes offline', async () => {
    const device = { id: deviceId, spotify_playback_device_id: null, spotify_player_name: 'Kiosk', spotify_player_connected_at: new Date(), spotify_player_is_active: false, is_active: true, last_heartbeat: new Date() };
    const markSpotifyPlayerInactive = vi.fn(async () => device);
    const updateSpotifyPlaybackTarget = vi.fn();
    const result = await invoke(makeController({ devices: { markSpotifyPlayerInactive, updateSpotifyPlaybackTarget } as Partial<DevicesService> }).kioskRegister, {
      body: { device_id: deviceId, device_pwd: 'pwd', spotify_device_id: 'sdk-device', player_name: 'Kiosk', is_active: false },
    });
    expect(markSpotifyPlayerInactive).toHaveBeenCalledWith(deviceId, 'Kiosk');
    expect(updateSpotifyPlaybackTarget).not.toHaveBeenCalled();
    expect(result.json).toEqual({ success: true, data: { device }, message: 'Kiosk Spotify device registered' });
  });

  it('requires spotify_device_id for an active registration', async () => {
    const result = await invoke(makeController().kioskRegister, { body: { device_id: deviceId, device_pwd: 'pwd', is_active: true } });
    expect(result.error).toMatchObject({ statusCode: 400, message: 'spotify_device_id is required' });
  });
});
