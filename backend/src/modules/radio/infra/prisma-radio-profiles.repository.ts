import type { PrismaClient } from '../../../../generated/prisma/client.js';
import type {
  DeviceOverrideInput,
  RadioProfileAssetDetail,
  RadioProfileAssetRecord,
  RadioProfileInput,
  RadioProfileRecord,
  RadioProfileSlotType,
  RadioProfilesRepository,
} from '../ports/radio-profiles.repository.js';

type ProfileRow = { id: string; name: string; autoplaySpotifyPlaylistUri: string | null; jingleEveryNSongs: number | null; adBreakIntervalMinutes: number | null; isActive: boolean | null; createdAt: Date | null; updatedAt: Date | null };
type AssetRow = { id: string; radioProfileId: string; songId: string; slotType: string; sortOrder: number | null; createdAt: Date | null };

const toProfile = (row: ProfileRow): RadioProfileRecord => ({
  id: row.id,
  name: row.name,
  autoplay_spotify_playlist_uri: row.autoplaySpotifyPlaylistUri,
  jingle_every_n_songs: row.jingleEveryNSongs,
  ad_break_interval_minutes: row.adBreakIntervalMinutes,
  is_active: row.isActive,
  created_at: row.createdAt,
  updated_at: row.updatedAt,
});
const toAsset = (row: AssetRow): RadioProfileAssetRecord => ({ id: row.id, radio_profile_id: row.radioProfileId, song_id: row.songId, slot_type: row.slotType, sort_order: row.sortOrder, created_at: row.createdAt });
const toProfileData = (input: RadioProfileInput) => ({
  ...(input.name !== undefined ? { name: input.name } : {}),
  ...(input.autoplaySpotifyPlaylistUri !== undefined ? { autoplaySpotifyPlaylistUri: input.autoplaySpotifyPlaylistUri } : {}),
  ...(input.jingleEveryNSongs !== undefined ? { jingleEveryNSongs: input.jingleEveryNSongs } : {}),
  ...(input.adBreakIntervalMinutes !== undefined ? { adBreakIntervalMinutes: input.adBreakIntervalMinutes } : {}),
  ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
});
const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

export class PrismaRadioProfilesRepository implements RadioProfilesRepository {
  constructor(private readonly client: PrismaClient) {}

  async list() {
    const [profiles, counts] = await Promise.all([
      this.client.radioProfile.findMany({ orderBy: { name: 'asc' } }),
      this.client.radioProfileAsset.groupBy({ by: ['radioProfileId', 'slotType'], _count: { _all: true } }),
    ]);
    const countFor = (profileId: string, slotType: RadioProfileSlotType) => String(counts.find((row) => row.radioProfileId === profileId && row.slotType === slotType)?._count._all ?? 0);
    return profiles.map((row) => ({ ...toProfile(row), jingle_count: countFor(row.id, 'jingle'), ad_count: countFor(row.id, 'ad') }));
  }

  async findById(id: string) {
    const row = await this.client.radioProfile.findUnique({ where: { id } });
    return row ? toProfile(row) : null;
  }

  // Legacy order: slot_type, COALESCE(sort_order, 0), song title.
  async listAssets(profileId: string) {
    const rows = await this.client.radioProfileAsset.findMany({
      where: { radioProfileId: profileId },
      include: { song: { select: { title: true, artist: true, sourceType: true, visibility: true, assetRole: true, fileUrl: true } } },
    });
    return rows
      .map((row): RadioProfileAssetDetail => ({
        ...toAsset(row),
        title: row.song.title,
        artist: row.song.artist,
        source_type: row.song.sourceType,
        visibility: row.song.visibility,
        asset_role: row.song.assetRole,
        file_url: row.song.fileUrl,
      }))
      .sort((left, right) => compareText(left.slot_type, right.slot_type) || (left.sort_order ?? 0) - (right.sort_order ?? 0) || compareText(left.title, right.title));
  }

  async create(input: RadioProfileInput & { name: string }) {
    return toProfile(await this.client.radioProfile.create({ data: { ...toProfileData(input), name: input.name, isActive: input.isActive ?? true } }));
  }

  async update(id: string, input: RadioProfileInput, updatedAt: Date) {
    const result = await this.client.radioProfile.updateMany({ where: { id }, data: { ...toProfileData(input), updatedAt } });
    return result.count ? this.findById(id) : null;
  }

  async delete(id: string) {
    const result = await this.client.radioProfile.deleteMany({ where: { id } });
    return result.count > 0;
  }

  async findSong(songId: string) {
    const song = await this.client.song.findUnique({ where: { id: songId }, select: { id: true, sourceType: true, visibility: true, assetRole: true, isActive: true, isBlocked: true } });
    return song ? { id: song.id, source_type: song.sourceType, visibility: song.visibility, asset_role: song.assetRole, is_active: song.isActive, is_blocked: song.isBlocked } : null;
  }

  async upsertAsset(input: { profileId: string; songId: string; slotType: RadioProfileSlotType; sortOrder: number | null }) {
    return toAsset(await this.client.radioProfileAsset.upsert({
      where: { radioProfileId_songId_slotType: { radioProfileId: input.profileId, songId: input.songId, slotType: input.slotType } },
      create: { radioProfileId: input.profileId, songId: input.songId, slotType: input.slotType, sortOrder: input.sortOrder },
      update: { sortOrder: input.sortOrder },
    }));
  }

  async deleteAsset(profileId: string, songId: string, slotType: RadioProfileSlotType) {
    const result = await this.client.radioProfileAsset.deleteMany({ where: { radioProfileId: profileId, songId, slotType } });
    return result.count > 0;
  }

  async deviceExists(deviceId: string) {
    return Boolean(await this.client.device.findUnique({ where: { id: deviceId }, select: { id: true } }));
  }

  async assignDevice(deviceId: string, profileId: string | null) {
    const device = await this.client.device.update({ where: { id: deviceId }, data: { radioProfileId: profileId }, select: { id: true, radioProfileId: true } });
    return { id: device.id, radio_profile_id: device.radioProfileId };
  }

  async updateDeviceOverride(deviceId: string, input: DeviceOverrideInput) {
    const device = await this.client.device.update({
      where: { id: deviceId },
      data: {
        ...(input.overrideEnabled !== undefined ? { overrideEnabled: input.overrideEnabled } : {}),
        ...(input.autoplaySpotifyPlaylistUri !== undefined ? { overrideAutoplaySpotifyPlaylistUri: input.autoplaySpotifyPlaylistUri } : {}),
        ...(input.jingleEveryNSongs !== undefined ? { overrideJingleEveryNSongs: input.jingleEveryNSongs } : {}),
        ...(input.adBreakIntervalMinutes !== undefined ? { overrideAdBreakIntervalMinutes: input.adBreakIntervalMinutes } : {}),
      },
      select: { id: true, overrideEnabled: true, overrideAutoplaySpotifyPlaylistUri: true, overrideJingleEveryNSongs: true, overrideAdBreakIntervalMinutes: true },
    });
    return {
      id: device.id,
      override_enabled: device.overrideEnabled,
      override_autoplay_spotify_playlist_uri: device.overrideAutoplaySpotifyPlaylistUri,
      override_jingle_every_n_songs: device.overrideJingleEveryNSongs,
      override_ad_break_interval_minutes: device.overrideAdBreakIntervalMinutes,
    };
  }
}
