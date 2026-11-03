export interface NowPlayingInput {
  title: string;
  artist?: string | null;
  coverUrl?: string | null;
}

export interface RadioHistorySource {
  channelId: string;
  metadataUrl: string;
}

export function normalizeText(value: unknown): string {
  return String(value ?? '').trim();
}

const field = (value: unknown, key: string): unknown => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined);

// Parses RADIO_HISTORY_SOURCES (JSON array of { channelId, metadataUrl }). Returns null when the
// value is not valid JSON so the caller can report the misconfiguration.
export function parseRadioHistorySources(raw: string | undefined): RadioHistorySource[] | null {
  if (!raw || !raw.trim()) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((entry) => ({ channelId: normalizeText(field(entry, 'channelId')), metadataUrl: normalizeText(field(entry, 'metadataUrl')) }))
    .filter((entry) => entry.channelId && entry.metadataUrl);
}

// Accepts an ICY "Artist - Title" string, Icecast status-json.xsl, or common now-playing JSON shapes.
export function parseNowPlayingPayload(data: unknown): NowPlayingInput | null {
  if (data == null) return null;

  if (typeof data === 'string') {
    const text = data.trim();
    if (!text) return null;
    const separatorIndex = text.indexOf(' - ');
    if (separatorIndex > 0) {
      return { artist: text.slice(0, separatorIndex).trim() || null, title: text.slice(separatorIndex + 3).trim() };
    }
    return { title: text };
  }

  if (typeof data !== 'object') return null;

  const icestatsSource = field(field(data, 'icestats'), 'source');
  const icySource = Array.isArray(icestatsSource) ? icestatsSource[0] : icestatsSource;
  if (icySource && typeof icySource === 'object') return parseNowPlayingPayload(icySource);

  const now = field(data, 'now_playing') ?? field(data, 'nowplaying') ?? field(data, 'current') ?? data;
  const song = field(now, 'song') ?? now;

  const title = normalizeText(field(song, 'title') ?? field(song, 'track') ?? field(song, 'streamTitle') ?? field(song, 'name') ?? field(now, 'title'));
  if (!title) return null;

  return {
    title,
    artist: normalizeText(field(song, 'artist') ?? field(song, 'artist_name') ?? field(now, 'artist')) || null,
    coverUrl: normalizeText(field(song, 'cover_url') ?? field(song, 'coverUrl') ?? field(song, 'art') ?? field(song, 'artwork_url') ?? field(song, 'image')) || null,
  };
}
