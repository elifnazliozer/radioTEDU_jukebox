import { describe, expect, it, vi } from 'vitest';
import type { SpotifyCatalogProvider, SpotifyTrack } from '../integrations/spotify/ports/spotify-catalog.port.js';
import type { CatalogRepository, CatalogTrackSearch, ContentFilterSettings } from '../catalog/ports/catalog.repository.js';
import type { AddSongResult, JukeboxRepository, QueueItemRow } from './ports/jukebox.repository.js';
import { LrclibLyricsAdapter } from '../integrations/spotify/infra/lrclib-lyrics.adapter.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { JukeboxService } from './jukebox.service.js';

// Real JukeboxService + CatalogService + LrclibLyricsAdapter; only lrclib's HTTP answers and the database are faked.
const DEVICE = 'device-id';
const reply = (status: number, body: unknown = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const LYRICS = { trackName: 'x', artistName: 'y', syncedLyrics: '[00:01.00] hello sunshine\n[00:05.00] love is in the air', plainLyrics: null };
const PROFANE = { trackName: 'x', artistName: 'y', syncedLyrics: null, plainLyrics: 'siktir git buradan' };

// The lyrics cache is shared by every adapter instance, so each test uses its own song.
let counter = 0;
function nextTrack(overrides: Partial<SpotifyTrack> = {}): SpotifyTrack {
  const id = String(++counter).padStart(22, '0');
  return { spotify_uri: `spotify:track:${id}`, spotify_id: id, title: `Lyrics Required Song ${counter}`, artist: 'Integration Artist', artist_id: 'artist', album: 'Album', cover_url: '', duration_ms: 200_000, explicit: false, popularity: 95, ...overrides };
}

const row: QueueItemRow = { id: 'queue-1', device_id: DEVICE, song_id: 'song-1', added_by: 'user-1', queue_reason: 'user', autoplay_radio_profile_id: null, status: 'pending', priority_score: '0', upvotes: 0, downvotes: 0, position: null, added_at: null, played_at: null, started_at: null };

function setup(options: { lrclib: (url: string) => Promise<ReturnType<typeof reply>>; track: SpotifyTrack; role?: 'user' | 'admin'; settings?: Partial<ContentFilterSettings> }) {
  const settings: ContentFilterSettings = { lyrics_filter_enabled: true, block_unverified_obscure_tracks: true, min_popularity_without_lyrics: 15, ...options.settings };
  const catalogRepository: CatalogRepository = {
    listLocalSongs: vi.fn().mockResolvedValue([]),
    loadModerationSnapshot: vi.fn().mockResolvedValue({ blockedSpotifyIds: new Set(), blockedArtistIds: new Set(), blockedArtistNames: new Set(), blockedKeywords: [] }),
    loadContentFilterSettings: vi.fn().mockResolvedValue(settings),
  };
  const lrclib = vi.fn(async (url: string) => options.lrclib(url));
  const lyrics = new LrclibLyricsAdapter(lrclib as never);
  const catalog = new CatalogService(catalogRepository, {} as SpotifyCatalogProvider & CatalogTrackSearch, lyrics);
  const created: AddSongResult = { kind: 'created', item: row, songId: 'song-1', sourceType: 'spotify', spotifyUri: options.track.spotify_uri };
  const repository = {
    getQueueWriter: vi.fn().mockResolvedValue({ kind: 'ok', role: options.role ?? 'user', isGuest: false }),
    addSong: vi.fn().mockResolvedValue(created),
    getSpotifyAutoStartContext: vi.fn().mockResolvedValue({ hasPlaying: true, currentSongId: 'other', pendingCount: 2, targetDeviceId: null, targetIsActive: false }),
    readQueue: vi.fn().mockResolvedValue({ rows: [], currentSong: null }),
  };
  const spotify = { getTrackByUri: vi.fn().mockResolvedValue(options.track) } as unknown as SpotifyCatalogProvider;
  const events = { queueUpdated: vi.fn(), songSkipped: vi.fn(), songRejected: vi.fn(), forceLogout: vi.fn(), kioskHeartbeat: vi.fn(), playbackProgress: vi.fn() };
  const jukebox = new JukeboxService(repository as unknown as JukeboxRepository, spotify, catalog, { now: () => new Date() }, events);
  return { jukebox, catalog, repository, lrclib };
}
const add = (jukebox: JukeboxService, track: SpotifyTrack) => jukebox.addSong({ deviceId: DEVICE, userId: 'user-1', spotifyUri: track.spotify_uri });

describe('queueing a Spotify track requires lyrics (lrclib → catalog → jukebox)', () => {
  it('rejects a very popular track that lrclib has no lyrics for, and writes nothing to the queue', async () => {
    const track = nextTrack({ popularity: 100 });
    const { jukebox, repository } = setup({ track, lrclib: async () => reply(404, {}) });
    await expect(add(jukebox, track)).resolves.toEqual({ kind: 'rejected', reason: 'Şarkının sözleri bulunamadığı için eklenemedi' });
    expect(repository.addSong).not.toHaveBeenCalled();
  });

  it('rejects when lrclib only has an empty search result', async () => {
    const track = nextTrack();
    const { jukebox, repository } = setup({ track, lrclib: async (url) => url.includes('/api/search') ? reply(200, []) : reply(404, {}) });
    await expect(add(jukebox, track)).resolves.toMatchObject({ kind: 'rejected', reason: expect.stringContaining('sözleri bulunamadı') });
    expect(repository.addSong).not.toHaveBeenCalled();
  });

  it('rejects an instrumental entry whose lyrics are empty', async () => {
    const track = nextTrack();
    const instrumental = { trackName: 'x', artistName: 'y', instrumental: true, plainLyrics: null, syncedLyrics: null };
    const { jukebox } = setup({ track, lrclib: async () => reply(200, instrumental) });
    await expect(add(jukebox, track)).resolves.toMatchObject({ kind: 'rejected' });
  });

  it('admits a clean track that has lyrics', async () => {
    const track = nextTrack();
    const { jukebox, repository } = setup({ track, lrclib: async () => reply(200, LYRICS) });
    await expect(add(jukebox, track)).resolves.toMatchObject({ kind: 'created' });
    expect(repository.addSong).toHaveBeenCalledTimes(1);
  });

  it('still rejects profane lyrics with the profanity reason', async () => {
    const track = nextTrack();
    const { jukebox } = setup({ track, lrclib: async () => reply(200, PROFANE) });
    await expect(add(jukebox, track)).resolves.toMatchObject({ kind: 'rejected', reason: expect.stringContaining('uygunsuz/küfürlü') });
  });

  it('rejects with a retry message while lrclib is down, then admits the same song once it is back', async () => {
    const track = nextTrack();
    let down = true;
    const { jukebox, repository } = setup({ track, lrclib: async () => down ? reply(503) : reply(200, LYRICS) });
    const first = await add(jukebox, track);
    expect(first).toMatchObject({ kind: 'rejected', reason: expect.stringContaining('tekrar deneyin') });
    expect(repository.addSong).not.toHaveBeenCalled();
    down = false; // An outage must not be cached as "no lyrics".
    await expect(add(jukebox, track)).resolves.toMatchObject({ kind: 'created' });
  });

  it('rejects when the lrclib request times out or the network fails', async () => {
    const track = nextTrack();
    const { jukebox } = setup({ track, lrclib: async () => { throw new DOMException('timeout', 'TimeoutError'); } });
    await expect(add(jukebox, track)).resolves.toMatchObject({ kind: 'rejected', reason: expect.stringContaining('tekrar deneyin') });
  });

  it('remembers a real "no lyrics" answer, so the same song is not looked up again', async () => {
    const track = nextTrack();
    const { jukebox, lrclib } = setup({ track, lrclib: async () => reply(404, {}) });
    await add(jukebox, track);
    const calls = lrclib.mock.calls.length;
    await add(jukebox, track);
    expect(lrclib.mock.calls.length).toBe(calls);
  });

  it('lets administrators queue a track without lyrics (administrators bypass the filter)', async () => {
    const track = nextTrack();
    const { jukebox, repository } = setup({ track, role: 'admin', lrclib: async () => reply(404, {}) });
    await expect(add(jukebox, track)).resolves.toMatchObject({ kind: 'created' });
    expect(repository.addSong).toHaveBeenCalledTimes(1);
  });

  it('admits a track without lyrics when the admin turned the unverified-track block off', async () => {
    const track = nextTrack();
    const { jukebox } = setup({ track, settings: { block_unverified_obscure_tracks: false }, lrclib: async () => reply(404, {}) });
    await expect(add(jukebox, track)).resolves.toMatchObject({ kind: 'created' });
  });

  it('does not ask lrclib at all when the lyrics filter is off', async () => {
    const track = nextTrack();
    const { jukebox, lrclib } = setup({ track, settings: { lyrics_filter_enabled: false }, lrclib: async () => reply(404, {}) });
    await expect(add(jukebox, track)).resolves.toMatchObject({ kind: 'created' });
    expect(lrclib).not.toHaveBeenCalled();
  });

  it('is not bypassed by popularity: low and high popularity are both rejected without lyrics', async () => {
    for (const popularity of [0, 14, 15, 50, 100]) {
      const track = nextTrack({ popularity });
      const { jukebox } = setup({ track, lrclib: async () => reply(404, {}) });
      await expect(add(jukebox, track)).resolves.toMatchObject({ kind: 'rejected' });
    }
  });
});

describe('autoplay/catalog admission uses the same rule', () => {
  it('canQueueSpotifyTrack is false without lyrics and true with clean lyrics', async () => {
    const without = nextTrack();
    expect(await setup({ track: without, lrclib: async () => reply(404, {}) }).catalog.canQueueSpotifyTrack(without)).toBe(false);
    const withLyrics = nextTrack();
    expect(await setup({ track: withLyrics, lrclib: async () => reply(200, LYRICS) }).catalog.canQueueSpotifyTrack(withLyrics)).toBe(true);
  });

  it('search-time listing does not require lyrics (only queueing does)', async () => {
    const track = nextTrack();
    const { catalog, lrclib } = setup({ track, lrclib: async () => reply(404, {}) });
    const [decision] = await (catalog as unknown as { contentFilter: { evaluate(t: SpotifyTrack[], o: { includeLyrics: boolean }): Promise<Array<{ allowed: boolean }>> } }).contentFilter.evaluate([track], { includeLyrics: false });
    expect(decision!.allowed).toBe(true);
    expect(lrclib).not.toHaveBeenCalled();
  });
});
