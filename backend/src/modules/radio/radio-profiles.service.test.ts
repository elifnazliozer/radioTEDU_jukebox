import { describe, expect, it, vi } from 'vitest';
import { NotFoundError, ValidationError } from '../../core/errors/app-error.js';
import type { RadioProfilesRepository } from './ports/radio-profiles.repository.js';
import { createRadioProfilesController } from './radio-profiles.controller.js';
import { toDeviceOverrideInput, toProfileInput } from './radio-profiles.schema.js';
import { RadioProfilesService } from './radio-profiles.service.js';

const now = new Date('2026-11-02T12:00:00.000Z');
const profileId = '11111111-1111-4111-8111-111111111111';
const songId = '22222222-2222-4222-8222-222222222222';
const deviceId = '33333333-3333-4333-8333-333333333333';
const profile = { id: profileId, name: 'Morning', autoplay_spotify_playlist_uri: null, jingle_every_n_songs: 3, ad_break_interval_minutes: null, is_active: true, created_at: now, updated_at: now };
const hiddenJingle = { id: songId, source_type: 'local', visibility: 'hidden', asset_role: 'jingle', is_active: true, is_blocked: false };

function createRepository(overrides: Partial<Record<keyof RadioProfilesRepository, unknown>> = {}) {
  return {
    list: vi.fn().mockResolvedValue([]),
    findById: vi.fn().mockResolvedValue(profile),
    listAssets: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue(profile),
    update: vi.fn().mockResolvedValue(profile),
    delete: vi.fn().mockResolvedValue(true),
    findSong: vi.fn().mockResolvedValue(hiddenJingle),
    upsertAsset: vi.fn().mockResolvedValue({ id: 'asset', radio_profile_id: profileId, song_id: songId, slot_type: 'jingle', sort_order: null, created_at: now }),
    deleteAsset: vi.fn().mockResolvedValue(true),
    deviceExists: vi.fn().mockResolvedValue(true),
    assignDevice: vi.fn().mockResolvedValue({ id: deviceId, radio_profile_id: profileId }),
    updateDeviceOverride: vi.fn().mockResolvedValue({ id: deviceId, override_enabled: true, override_autoplay_spotify_playlist_uri: null, override_jingle_every_n_songs: null, override_ad_break_interval_minutes: null }),
    ...overrides,
  } as unknown as RadioProfilesRepository & Record<keyof RadioProfilesRepository, ReturnType<typeof vi.fn>>;
}

function createResponse() {
  const res = { statusCode: 200, body: undefined as unknown, status(code: number) { res.statusCode = code; return res; }, json(body: unknown) { res.body = JSON.parse(JSON.stringify(body)); return res; } };
  return res;
}

describe('radio profile payload normalisation', () => {
  it('stores blank playlist URIs as null and drops omitted fields', () => {
    expect(toProfileInput({ name: 'A', autoplay_spotify_playlist_uri: '  ', jingle_every_n_songs: null })).toEqual({ name: 'A', autoplaySpotifyPlaylistUri: null, jingleEveryNSongs: null });
    expect(toDeviceOverrideInput({ override_enabled: false })).toEqual({ overrideEnabled: false });
  });
});

describe('RadioProfilesService', () => {
  it('returns the profile with its assets and 404s unknown profiles', async () => {
    const repository = createRepository();
    const service = new RadioProfilesService(repository, { now: () => now });
    await expect(service.get(profileId)).resolves.toEqual({ ...profile, assets: [] });

    repository.findById.mockResolvedValue(null);
    await expect(service.get(profileId)).rejects.toThrow(new NotFoundError('Radio profile not found'));
    repository.update.mockResolvedValue(null);
    await expect(service.update(profileId, {})).rejects.toThrow('Radio profile not found');
  });

  it('stamps updated_at from the clock', async () => {
    const repository = createRepository();
    await new RadioProfilesService(repository, { now: () => now }).update(profileId, { name: 'Evening' });
    expect(repository.update).toHaveBeenCalledWith(profileId, { name: 'Evening' }, now);
  });

  it('attaches only hidden local songs whose asset role matches the slot', async () => {
    const repository = createRepository();
    const service = new RadioProfilesService(repository, { now: () => now });
    await service.attachAsset(profileId, { songId, slotType: 'jingle', sortOrder: null });
    expect(repository.upsertAsset).toHaveBeenCalledWith({ profileId, songId, slotType: 'jingle', sortOrder: null });

    await expect(service.attachAsset(profileId, { songId, slotType: 'ad', sortOrder: 1 })).rejects.toThrow(ValidationError);
    repository.findSong.mockResolvedValue(null);
    await expect(service.attachAsset(profileId, { songId, slotType: 'jingle', sortOrder: 1 })).rejects.toThrow('Song not found');
  });

  it('reports missing devices and profiles on assignment', async () => {
    const repository = createRepository();
    const service = new RadioProfilesService(repository, { now: () => now });
    await expect(service.assignDevice(deviceId, null)).resolves.toEqual({ id: deviceId, radio_profile_id: profileId });

    repository.findById.mockResolvedValue(null);
    await expect(service.assignDevice(deviceId, profileId)).rejects.toThrow('Radio profile not found');
    repository.deviceExists.mockResolvedValue(false);
    await expect(service.updateDeviceOverride(deviceId, {})).rejects.toThrow('Device not found');
  });
});

describe('radio profile controller envelopes', () => {
  it('uses the legacy success and error envelopes and status codes', async () => {
    const repository = createRepository();
    const controller = createRadioProfilesController(new RadioProfilesService(repository, { now: () => now }));
    const next = vi.fn();

    const created = createResponse();
    await controller.create({ body: { name: 'Morning' }, params: {} } as never, created as never, next);
    expect(created.statusCode).toBe(200);
    expect(created.body).toEqual({ success: true, data: { profile: JSON.parse(JSON.stringify(profile)) }, message: 'Radio profile created' });

    const invalid = createResponse();
    await controller.get({ params: { id: 'nope' } } as never, invalid as never, next);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toEqual({ success: false, error: 'Invalid radio profile ID', code: 'INVALID_RADIO_PROFILE_ID' });

    repository.deleteAsset.mockResolvedValue(false);
    const missing = createResponse();
    await controller.detachAsset({ params: { id: profileId, songId, slotType: 'jingle' } } as never, missing as never, next);
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toEqual({ success: false, error: 'Radio profile asset not found' });

    const override = createResponse();
    await controller.overrideDevice({ params: { deviceId }, body: {} } as never, override as never, next);
    expect(override.body).toMatchObject({ success: true, message: 'Device override updated' });
    expect(next).not.toHaveBeenCalled();
  });
});
