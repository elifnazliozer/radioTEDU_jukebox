import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Environment } from '../../../core/config/env.js';
import { ServiceUnavailableError } from '../../../core/errors/app-error.js';
import type { SpotifyConfigReader } from './ports/spotify-config.repository.js';
import type { SpotifyOAuthHttpProvider } from './ports/spotify-oauth-http.port.js';
import type { SpotifyOAuthRepository } from './ports/spotify-oauth.repository.js';
import { SpotifyOAuthService } from './spotify-oauth.service.js';
import { chooseSpotifyAutoDiscoveryDevice } from './spotify-playback-target.js';
import { SpotifyOAuthHttpAdapter } from './infra/spotify-oauth-http.adapter.js';
import { SpotifyWebApiAdapter } from './infra/spotify-web-api.adapter.js';

const environment = { NODE_ENV: 'test', SPOTIFY_REDIRECT_URI: 'https://radiotedu.com/jukebox/api/v1/spotify/callback', CORS_ORIGINS: [] as string[] } as Environment;
const now = new Date('2026-11-02T10:00:00.000Z');
const deviceId = '7c0b8a0e-0d8a-4c3e-9a55-3b1f1a2c4d5e';
const trackUri = 'spotify:track:1234567890123456789012';
const auth = {
  id: 'auth-1', userId: null, deviceId, accessToken: 'access', refreshToken: 'refresh', expiresAt: new Date(now.getTime() + 3_600_000),
  scopes: 'streaming user-modify-playback-state user-read-playback-state', spotifyAccountId: 'acct', spotifyDisplayName: 'Kiosk',
  spotifyEmail: null, spotifyProduct: 'premium', spotifyCountry: 'TR',
};

function makeService(target: { targetId: string | null; isActive: boolean } | null, http: Partial<SpotifyOAuthHttpProvider> = {}) {
  const repository = {
    getDeviceAuth: vi.fn(async () => auth),
    saveDeviceAuth: vi.fn(async () => undefined),
    getPlaybackTarget: vi.fn(async () => (target ? { ...target, name: 'Lobby kiosk', deviceCode: 'RADIO-01' } : null)),
    savePlaybackTarget: vi.fn(async () => undefined),
    clearPlaybackTarget: vi.fn(async () => undefined),
  } as unknown as SpotifyOAuthRepository;
  const httpProvider = {
    requestToken: vi.fn(async () => ({ access_token: 'renewed', expires_in: 3600 })),
    listPlaybackDevices: vi.fn(async () => [
      { id: 'phone', name: "Someone's phone", is_active: true, type: 'Smartphone', volume_percent: null },
      { id: 'sdk', name: 'Lobby kiosk', is_active: false, type: 'Computer', volume_percent: null },
    ]),
    transferPlayback: vi.fn(async () => undefined),
    playTrack: vi.fn(async () => undefined),
    ...http,
  } as unknown as SpotifyOAuthHttpProvider;
  const config = { getCredentials: vi.fn(async () => ({ clientId: 'id', clientSecret: 'secret' })) } as unknown as SpotifyConfigReader;
  return { service: new SpotifyOAuthService(config, repository, environment, { now: () => now }, httpProvider), repository, httpProvider };
}

afterEach(() => vi.unstubAllGlobals());

describe('Spotify playback dispatch', () => {
  it('adopts the kiosk SDK player when no target is registered, then transfers and plays', async () => {
    const { service, repository, httpProvider } = makeService({ targetId: null, isActive: false });
    await service.playTrack(deviceId, trackUri);

    expect(repository.savePlaybackTarget).toHaveBeenCalledWith(deviceId, { targetId: 'sdk', playerName: 'Lobby kiosk' });
    expect(httpProvider.transferPlayback).toHaveBeenCalledWith({ accessToken: 'access', targetDeviceId: 'sdk', play: true });
    expect(httpProvider.playTrack).toHaveBeenCalledWith({ accessToken: 'access', targetDeviceId: 'sdk', trackUri });
  });

  it('fails with SPOTIFY_DEVICE_REQUIRED when discovery finds nothing', async () => {
    const { service } = makeService(null, { listPlaybackDevices: vi.fn(async () => []) });
    await expect(service.playTrack(deviceId, trackUri)).rejects.toMatchObject({ code: 'SPOTIFY_DEVICE_REQUIRED' });
  });

  it('forgets a target Spotify no longer knows', async () => {
    const { service, repository } = makeService({ targetId: 'gone', isActive: true }, {
      transferPlayback: vi.fn(async () => { throw new ServiceUnavailableError('gone', 'SPOTIFY_DEVICE_NOT_FOUND'); }),
    });
    await expect(service.playTrack(deviceId, trackUri)).rejects.toMatchObject({ code: 'SPOTIFY_DEVICE_NOT_FOUND' });
    expect(repository.clearPlaybackTarget).toHaveBeenCalledWith(deviceId);
  });

  it('refreshes a rejected token once and retries', async () => {
    const transferPlayback = vi.fn()
      .mockRejectedValueOnce(new ServiceUnavailableError('401', 'SPOTIFY_TOKEN_REJECTED'))
      .mockResolvedValueOnce(undefined);
    const { service, httpProvider } = makeService({ targetId: 'speaker', isActive: true }, { transferPlayback });
    await service.playTrack(deviceId, trackUri);

    expect(httpProvider.requestToken).toHaveBeenCalledOnce();
    expect(transferPlayback).toHaveBeenLastCalledWith({ accessToken: 'renewed', targetDeviceId: 'speaker', play: true });
    expect(httpProvider.listPlaybackDevices).not.toHaveBeenCalled();
  });

  it('prefers the kiosk player, then the active device, then a WIN- device, then the first', () => {
    const devices = [{ id: 'a', name: 'Phone' }, { id: 'b', name: 'WIN-PC' }, { id: 'c', name: 'Laptop', is_active: true }, { id: 'd', name: 'RadioTEDU RADIO-01' }];
    expect(chooseSpotifyAutoDiscoveryDevice(devices, { deviceCode: 'RADIO-01' })?.id).toBe('d');
    expect(chooseSpotifyAutoDiscoveryDevice(devices.slice(0, 3))?.id).toBe('c');
    expect(chooseSpotifyAutoDiscoveryDevice(devices.slice(0, 2))?.id).toBe('b');
    expect(chooseSpotifyAutoDiscoveryDevice(devices.slice(0, 1))?.id).toBe('a');
  });
});

describe('Spotify HTTP adapters', () => {
  it('plays inside the album context and falls back to uris', async () => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (String(url).includes('/tracks/')) return new Response(JSON.stringify({ album: { uri: 'spotify:album:abc' } }), { status: 200 });
      return new Response(null, { status: 204 });
    }));
    await new SpotifyOAuthHttpAdapter().playTrack({ accessToken: 't', targetDeviceId: 'sdk', trackUri });
    expect(calls[1]?.body).toEqual({ context_uri: 'spotify:album:abc', offset: { uri: trackUri } });
  });

  it('classifies a missing Spotify device', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { reason: 'NO_ACTIVE_DEVICE' } }), { status: 404 })));
    await expect(new SpotifyOAuthHttpAdapter().transferPlayback({ accessToken: 't', targetDeviceId: 'x', play: true }))
      .rejects.toMatchObject({ code: 'SPOTIFY_DEVICE_NOT_FOUND' });
  });

  it('maps the playback snapshot to the legacy field names', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      device: { id: 'sdk' }, is_playing: true, progress_ms: 1200, item: { uri: trackUri, name: 'Song', duration_ms: 200000, artists: [{ name: 'Artist' }] },
    }), { status: 200 })));
    expect(await new SpotifyOAuthHttpAdapter().getPlaybackState('t')).toEqual({
      deviceId: 'sdk', isPlaying: true, progressMs: 1200, durationMs: 200000, itemUri: trackUri, trackName: 'Song', artistName: 'Artist',
    });
  });

  it('sends a search offset to Spotify', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      urls.push(String(url));
      return String(url).includes('/token')
        ? new Response(JSON.stringify({ access_token: 'c', expires_in: 3600 }), { status: 200 })
        : new Response(JSON.stringify({ tracks: { items: [] } }), { status: 200 });
    }));
    const adapter = new SpotifyWebApiAdapter({ getCredentials: async () => ({ clientId: 'id', clientSecret: 'secret' }) });
    await adapter.searchTracks('tarkan', 'TR', 10, 20);
    await adapter.searchTracks('tarkan', 'TR', 10);
    const searches = urls.filter((url) => url.includes('/search')).map((url) => new URL(url).searchParams);
    expect(searches[0]?.get('offset')).toBe('20');
    expect(searches[1]?.has('offset')).toBe(false);
  });
});
