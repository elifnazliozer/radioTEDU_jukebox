import { z } from 'zod';

// Mirrors the legacy route schemas; integer upper bounds only guard the INTEGER columns.
const maxInt = 2_147_483_647;
const playlistUriSchema = z.string().trim().max(255).nullable().optional();
const positiveNullableIntegerSchema = z.number().int().positive().max(maxInt).nullable().optional();

export const uuidSchema = z.string().uuid();
export const createProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  autoplay_spotify_playlist_uri: playlistUriSchema,
  jingle_every_n_songs: positiveNullableIntegerSchema,
  ad_break_interval_minutes: positiveNullableIntegerSchema,
  is_active: z.boolean().optional(),
}).strict();
export const updateProfileSchema = createProfileSchema.partial().strict();
export const attachAssetSchema = z.object({ song_id: z.string().uuid(), slot_type: z.enum(['jingle', 'ad']), sort_order: z.number().int().min(0).max(maxInt).nullable().optional() }).strict();
export const deviceProfileSchema = z.object({ radio_profile_id: z.string().uuid().nullable().optional() }).strict();
export const deviceOverrideSchema = z.object({
  override_enabled: z.boolean().optional(),
  autoplay_spotify_playlist_uri: playlistUriSchema,
  jingle_every_n_songs: positiveNullableIntegerSchema,
  ad_break_interval_minutes: positiveNullableIntegerSchema,
}).strict();

// Legacy normalisation: blank playlist URIs are stored as NULL.
const normalizePlaylistUri = (value: string | null | undefined) => (value === undefined ? undefined : value?.trim() || null);
const definedOnly = <T extends Record<string, unknown>>(value: T) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;

export function toProfileInput(input: z.infer<typeof updateProfileSchema>) {
  return definedOnly({
    name: input.name,
    autoplaySpotifyPlaylistUri: normalizePlaylistUri(input.autoplay_spotify_playlist_uri),
    jingleEveryNSongs: input.jingle_every_n_songs,
    adBreakIntervalMinutes: input.ad_break_interval_minutes,
    isActive: input.is_active,
  });
}

export function toDeviceOverrideInput(input: z.infer<typeof deviceOverrideSchema>) {
  return definedOnly({
    overrideEnabled: input.override_enabled,
    autoplaySpotifyPlaylistUri: normalizePlaylistUri(input.autoplay_spotify_playlist_uri),
    jingleEveryNSongs: input.jingle_every_n_songs,
    adBreakIntervalMinutes: input.ad_break_interval_minutes,
  });
}
