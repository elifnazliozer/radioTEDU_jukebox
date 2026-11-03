import { describe, expect, it, vi } from 'vitest';
import type { DeviceRepository } from './ports/device.repository.js';
import { DevicesService } from './devices.service.js';

const DEVICE = '5e25467d-70d9-433a-aafd-9b6b839cd530';

function createService(updated: Record<string, unknown>) {
  const repository = {
    updateAdminDevice: vi.fn().mockResolvedValue(updated),
    updateSpotifyPlaybackTarget: vi.fn().mockResolvedValue({ id: DEVICE }),
    markSpotifyPlayerInactive: vi.fn().mockResolvedValue({ id: DEVICE, spotify_player_is_active: false }),
  } as unknown as DeviceRepository;
  const hooks = { playbackConfigChanged: vi.fn().mockResolvedValue(undefined), playbackTargetChanged: vi.fn().mockResolvedValue(undefined) };
  const service = new DevicesService(repository);
  service.setPlaybackHooks(hooks);
  return { service, hooks, repository };
}

describe('DevicesService playback side effects (legacy parity)', () => {
  it('refreshes autoplay when an enabled playlist override is saved', async () => {
    const { service, hooks } = createService({ override_enabled: true, override_autoplay_spotify_playlist_uri: 'spotify:playlist:1234567890123456789012' });
    await service.updateAdminDevice(DEVICE, { override_autoplay_spotify_playlist_uri: 'spotify:playlist:1234567890123456789012', override_enabled: true });
    expect(hooks.playbackConfigChanged).toHaveBeenCalledWith(DEVICE, { refreshAutoplay: true });
  });

  it('only republishes the queue when the override is disabled, and not for unrelated edits', async () => {
    const { service, hooks } = createService({ override_enabled: false, override_autoplay_spotify_playlist_uri: null });
    await service.updateAdminDevice(DEVICE, { override_enabled: false });
    expect(hooks.playbackConfigChanged).toHaveBeenCalledWith(DEVICE, { refreshAutoplay: false });
    hooks.playbackConfigChanged.mockClear();
    await service.updateAdminDevice(DEVICE, { name: 'Lobby' });
    expect(hooks.playbackConfigChanged).not.toHaveBeenCalled();
  });

  it('keeps the device update when the queue refresh fails and publishes after a target change', async () => {
    const { service, hooks } = createService({ override_enabled: true, override_autoplay_spotify_playlist_uri: 'spotify:playlist:1234567890123456789012' });
    hooks.playbackConfigChanged.mockRejectedValue(new Error('Spotify down'));
    await expect(service.updateAdminDevice(DEVICE, { override_enabled: true })).resolves.toMatchObject({ override_enabled: true });
    await service.updateSpotifyPlaybackTarget(DEVICE, { spotify_playback_device_id: 'connect-id' });
    expect(hooks.playbackTargetChanged).toHaveBeenCalledWith(DEVICE);
  });

  it('requeues Spotify playback and publishes the queue when the kiosk player goes inactive', async () => {
    const { service, hooks, repository } = createService({});
    await expect(service.markSpotifyPlayerInactive(DEVICE, ' Kiosk ')).resolves.toMatchObject({ spotify_player_is_active: false });
    expect(repository.markSpotifyPlayerInactive).toHaveBeenCalledWith(DEVICE, { playerName: 'Kiosk' });
    expect(hooks.playbackTargetChanged).toHaveBeenCalledWith(DEVICE);
  });
});
