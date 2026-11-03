import { NotFoundError, ValidationError } from '../../core/errors/app-error.js';
import type { Clock } from '../../core/ports/clock.port.js';
import type { DeviceOverrideInput, RadioProfileInput, RadioProfileSlotType, RadioProfilesRepository } from './ports/radio-profiles.repository.js';

// Error messages match the legacy route messages; controllers return them verbatim.
export class RadioProfilesService {
  constructor(
    private readonly repository: RadioProfilesRepository,
    private readonly clock: Clock,
  ) {}

  list() { return this.repository.list(); }

  async get(id: string) {
    const profile = await this.repository.findById(id);
    if (!profile) throw new NotFoundError('Radio profile not found');
    return { ...profile, assets: await this.repository.listAssets(id) };
  }

  create(input: RadioProfileInput & { name: string }) {
    return this.repository.create(input);
  }

  async update(id: string, input: RadioProfileInput) {
    const profile = await this.repository.update(id, input, this.clock.now());
    if (!profile) throw new NotFoundError('Radio profile not found');
    return profile;
  }

  async delete(id: string) {
    if (!await this.repository.delete(id)) throw new NotFoundError('Radio profile not found');
  }

  async attachAsset(profileId: string, input: { songId: string; slotType: RadioProfileSlotType; sortOrder: number | null }) {
    if (!await this.repository.findById(profileId)) throw new NotFoundError('Radio profile not found');
    const song = await this.repository.findSong(input.songId);
    if (!song) throw new NotFoundError('Song not found');
    const isAttachable = song.source_type === 'local'
      && song.visibility === 'hidden'
      && song.asset_role === input.slotType
      && song.is_blocked !== true
      && song.is_active !== false;
    if (!isAttachable) throw new ValidationError('Only hidden local songs with matching asset_role can be attached');
    return this.repository.upsertAsset({ profileId, ...input });
  }

  async detachAsset(profileId: string, songId: string, slotType: RadioProfileSlotType) {
    if (!await this.repository.deleteAsset(profileId, songId, slotType)) throw new NotFoundError('Radio profile asset not found');
  }

  async assignDevice(deviceId: string, profileId: string | null) {
    if (!await this.repository.deviceExists(deviceId)) throw new NotFoundError('Device not found');
    if (profileId && !await this.repository.findById(profileId)) throw new NotFoundError('Radio profile not found');
    return this.repository.assignDevice(deviceId, profileId);
  }

  async updateDeviceOverride(deviceId: string, input: DeviceOverrideInput) {
    if (!await this.repository.deviceExists(deviceId)) throw new NotFoundError('Device not found');
    return this.repository.updateDeviceOverride(deviceId, input);
  }
}
