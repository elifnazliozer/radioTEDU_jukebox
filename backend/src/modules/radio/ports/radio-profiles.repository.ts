// Records use the legacy snake_case row shapes returned by the old SQL routes.
export type RadioProfileSlotType = 'jingle' | 'ad';

export interface RadioProfileRecord {
  id: string;
  name: string;
  autoplay_spotify_playlist_uri: string | null;
  jingle_every_n_songs: number | null;
  ad_break_interval_minutes: number | null;
  is_active: boolean | null;
  created_at: Date | null;
  updated_at: Date | null;
}

// Counts are strings because legacy returned pg COUNT(*) (bigint) values unparsed.
export interface RadioProfileListItem extends RadioProfileRecord { jingle_count: string; ad_count: string }

export interface RadioProfileAssetRecord {
  id: string;
  radio_profile_id: string;
  song_id: string;
  slot_type: string;
  sort_order: number | null;
  created_at: Date | null;
}

export interface RadioProfileAssetDetail extends RadioProfileAssetRecord {
  title: string;
  artist: string;
  source_type: string;
  visibility: string;
  asset_role: string;
  file_url: string | null;
}

export interface RadioProfileInput {
  name?: string;
  autoplaySpotifyPlaylistUri?: string | null;
  jingleEveryNSongs?: number | null;
  adBreakIntervalMinutes?: number | null;
  isActive?: boolean;
}

export interface DeviceOverrideInput {
  overrideEnabled?: boolean;
  autoplaySpotifyPlaylistUri?: string | null;
  jingleEveryNSongs?: number | null;
  adBreakIntervalMinutes?: number | null;
}

export interface AttachableSong { id: string; source_type: string; visibility: string; asset_role: string; is_active: boolean | null; is_blocked: boolean | null }
export interface DeviceProfileAssignment { id: string; radio_profile_id: string | null }
export interface DeviceOverrideRecord {
  id: string;
  override_enabled: boolean;
  override_autoplay_spotify_playlist_uri: string | null;
  override_jingle_every_n_songs: number | null;
  override_ad_break_interval_minutes: number | null;
}

export interface RadioProfilesRepository {
  list(): Promise<RadioProfileListItem[]>;
  findById(id: string): Promise<RadioProfileRecord | null>;
  listAssets(profileId: string): Promise<RadioProfileAssetDetail[]>;
  create(input: RadioProfileInput & { name: string }): Promise<RadioProfileRecord>;
  update(id: string, input: RadioProfileInput, updatedAt: Date): Promise<RadioProfileRecord | null>;
  delete(id: string): Promise<boolean>;
  findSong(songId: string): Promise<AttachableSong | null>;
  upsertAsset(input: { profileId: string; songId: string; slotType: RadioProfileSlotType; sortOrder: number | null }): Promise<RadioProfileAssetRecord>;
  deleteAsset(profileId: string, songId: string, slotType: RadioProfileSlotType): Promise<boolean>;
  deviceExists(deviceId: string): Promise<boolean>;
  assignDevice(deviceId: string, profileId: string | null): Promise<DeviceProfileAssignment>;
  updateDeviceOverride(deviceId: string, input: DeviceOverrideInput): Promise<DeviceOverrideRecord>;
}
