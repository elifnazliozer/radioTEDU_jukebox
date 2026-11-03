import { describe, expect, it, vi } from 'vitest';
import type { Environment } from '../../../core/config/env.js';
import { ServiceUnavailableError } from '../../../core/errors/app-error.js';
import type { SpotifyConfigReader } from './ports/spotify-config.repository.js';
import type { SpotifyOAuthHttpProvider } from './ports/spotify-oauth-http.port.js';
import type { SpotifyDeviceAuthRecord, SpotifyOAuthRepository } from './ports/spotify-oauth.repository.js';
import { SpotifyOAuthService } from './spotify-oauth.service.js';

const environment = {
  NODE_ENV: 'test', SPOTIFY_REDIRECT_URI: 'https://radiotedu.com/jukebox/api/v1/spotify/callback',
  CORS_ORIGINS: ['https://admin.radiotedu.com'], SPOTIFY_ENCRYPTION_KEY: 'k'.repeat(64),
} as Environment;
const now = new Date('2026-11-02T10:00:00.000Z');
const clock = { now: () => now };
const deviceId = '7c0b8a0e-0d8a-4c3e-9a55-3b1f1a2c4d5e';

function record(overrides: Partial<SpotifyDeviceAuthRecord> = {}): SpotifyDeviceAuthRecord {
  return {
    id: 'auth-1', userId: null, deviceId, accessToken: 'access', refreshToken: 'refresh',
    expiresAt: new Date(now.getTime() + 60 * 60_000), scopes: 'streaming user-modify-playback-state user-read-playback-state',
    spotifyAccountId: 'acct', spotifyDisplayName: 'Kiosk', spotifyEmail: null, spotifyProduct: 'premium', spotifyCountry: 'TR',
    ...overrides,
  };
}

function makeService(initial: SpotifyDeviceAuthRecord | null, http: Partial<SpotifyOAuthHttpProvider> = {}) {
  let stored = initial;
  const repository = {
    saveOAuthState: vi.fn(async () => undefined),
    deviceExists: vi.fn(async () => true),
    getDeviceAuth: vi.fn(async (id: string) => (id === deviceId ? stored : null)),
    saveDeviceAuth: vi.fn(async (input: SpotifyDeviceAuthRecord) => { stored = { ...stored!, ...input }; }),
    deleteDeviceAuth: vi.fn(async () => { const existed = Boolean(stored); stored = null; return existed; }),
    getGlobalAuth: vi.fn(async () => null),
    listDeviceAuthIds: vi.fn(async () => (stored ? [deviceId] : [])),
  } as unknown as SpotifyOAuthRepository;
  const config = { getCredentials: vi.fn(async () => ({ clientId: 'id', clientSecret: 'secret' })) } as unknown as SpotifyConfigReader;
  const httpProvider = {
    requestToken: vi.fn(async () => ({ access_token: 'renewed', expires_in: 3600 })),
    listPlaybackDevices: vi.fn(async () => [{ id: 'speaker', name: 'Speaker', is_active: true, type: 'Speaker', volume_percent: null }]),
    ...http,
  } as unknown as SpotifyOAuthHttpProvider;
  return { service: new SpotifyOAuthService(config, repository, environment, clock, httpProvider), repository, httpProvider };
}

describe('Spotify device authorization status', () => {
  it('reports a disconnected kiosk with a null reason', async () => {
    const { service } = makeService(null);
    expect(await service.getDeviceAuthStatus(deviceId)).toEqual(expect.objectContaining({ deviceId, connected: false, reason: null, hasRefreshToken: false }));
  });

  it('reports a free account as not connected with the Premium reason', async () => {
    const { service } = makeService(record({ spotifyProduct: 'free' }));
    expect(await service.getDeviceAuthStatus(deviceId)).toEqual(expect.objectContaining({ connected: false, reason: 'Spotify Premium hesabı gerekli', spotifyProduct: 'free' }));
  });

  it('lists the missing playback scopes', async () => {
    const { service } = makeService(record({ scopes: 'streaming' }));
    expect((await service.getDeviceAuthStatus(deviceId)).reason).toBe('Spotify yetkileri eksik: user-modify-playback-state, user-read-playback-state');
  });

  it('refreshes a token that expires within five minutes', async () => {
    const { service, httpProvider } = makeService(record({ expiresAt: new Date(now.getTime() + 4 * 60_000) }));
    expect(await service.getDeviceAuthStatus(deviceId)).toEqual(expect.objectContaining({ connected: true, reason: null }));
    expect(httpProvider.requestToken).toHaveBeenCalledOnce();
  });

  it('drops a revoked grant and reports the reconnect reason', async () => {
    const { service, repository } = makeService(record({ expiresAt: new Date(now.getTime() - 1000) }), {
      requestToken: vi.fn(async () => { throw new ServiceUnavailableError('grant', 'SPOTIFY_INVALID_GRANT'); }),
    });
    const status = await service.getDeviceAuthStatus(deviceId);
    expect(status).toEqual(expect.objectContaining({ connected: false, reason: 'Spotify authorization expired for device. Please reconnect Spotify for this kiosk.' }));
    expect(repository.deleteDeviceAuth).toHaveBeenCalledWith(deviceId);
  });

  it('succeeds when disconnecting a kiosk that has no authorization', async () => {
    const { service } = makeService(null);
    await expect(service.deleteDeviceAuth(deviceId)).resolves.toBeUndefined();
  });
});

describe('Spotify kiosk playback token', () => {
  it('refuses a non-Premium account with the legacy kiosk message', async () => {
    const { service } = makeService(record({ spotifyProduct: 'free' }));
    await expect(service.getPlaybackToken(deviceId)).rejects.toMatchObject({ statusCode: 503, message: 'Spotify Premium hesabı gerekli' });
  });

  it('reports a kiosk without authorization with the legacy message', async () => {
    const { service } = makeService(null);
    await expect(service.getPlaybackToken(deviceId)).rejects.toMatchObject({ statusCode: 503, code: 'SPOTIFY_AUTH_REQUIRED', message: 'No Spotify authorization found for device' });
  });

  it('falls back to every authorized account when the requested kiosk has no token', async () => {
    const { service, httpProvider } = makeService(record({ spotifyProduct: 'free' }));
    // The kiosk token is refused (free account), so the aggregate lookup runs; it also skips that kiosk.
    expect(await service.playbackDevices(deviceId)).toEqual([]);
    expect(httpProvider.listPlaybackDevices).not.toHaveBeenCalled();

    const premium = makeService(record());
    expect(await premium.service.playbackDevices('ffffffff-0d8a-4c3e-9a55-3b1f1a2c4d5e')).toEqual([expect.objectContaining({ id: 'speaker' })]);
  });
});

describe('Spotify return origins', () => {
  it('accepts the public origin of the callback, which serves the kiosk', async () => {
    const { service } = makeService(record());
    const result = await service.startDeviceAuthorization(deviceId, 'https://radiotedu.com/jukebox/kiosk/?code=RADIO-01');
    expect(result.authUrl).toContain('device-auth%2Fcallback');
  });

  it('rejects other origins and non-HTTP schemes', async () => {
    const { service } = makeService(record());
    await expect(service.startDeviceAuthorization(deviceId, 'https://attacker.example')).rejects.toThrow('not allowed');
    await expect(service.startDeviceAuthorization(deviceId, 'javascript:alert(1)')).rejects.toThrow('Invalid Spotify return origin');
  });
});
