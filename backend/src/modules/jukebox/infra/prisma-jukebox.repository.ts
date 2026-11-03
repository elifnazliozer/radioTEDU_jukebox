import type { Prisma, PrismaClient } from '../../../../generated/prisma/client.js';
import { kioskSecretMatches } from '../../../core/security/kiosk-credential.js';
import type { AddSongResult, AutoplayAccess, JukeboxRepository, NowPlayingSong, QueueItemRecord, QueueItemRow, QueueSongFallback, QueueWriter, VoteResult } from '../ports/jukebox.repository.js';
import type { SpotifyTrack } from '../../integrations/spotify/ports/spotify-catalog.port.js';
import {
  QUEUE_ADD_RANK_BONUS, buildQueueVoteSkipDecision, getIstanbulDayKey, getIstanbulStartOfDay, getIstanbulYearMonth,
  getMemberSongQuotaBlock, getRequesterRankDelta, getSongScoreDelta, getStoredVoteValue, nextMemberSongQuotaWindow,
  resolveFinalQueueVoteKind,
} from '../jukebox-scoring.js';

type Tx = Prisma.TransactionClient;
type StoredCredential = { credentialHash: string; expiresAt: Date; revokedAt: Date | null } | null | undefined;

const SYSTEM_USER_EMAIL = 'system@radiotedu.com';
const RECENTLY_PLAYED_WINDOW_MS = 15 * 60_000;

function toQueueItemRecord(item: {
  id: string; deviceId: string; songId: string; addedBy: string; status: string | null; queueReason: string; autoplayRadioProfileId: string | null;
  priorityScore: { toString(): string } | null; upvotes: number | null; downvotes: number | null; position: number | null; addedAt: Date | null; playedAt: Date | null; startedAt: Date | null;
  song: { title: string; artist: string; coverUrl: string | null; durationMs: number | null; spotifyUri: string | null; spotifyId: string | null; sourceType: string | null; fileUrl: string | null; assetRole: string | null };
  requester: { displayName: string };
  votes: Array<{ voteType: number }>;
}, userId?: string): QueueItemRecord {
  return {
    id: item.id,
    device_id: item.deviceId,
    song_id: item.songId,
    added_by: item.addedBy,
    status: item.status ?? 'pending',
    queue_reason: item.queueReason,
    autoplay_radio_profile_id: item.autoplayRadioProfileId,
    priority_score: item.priorityScore?.toString() ?? '0',
    upvotes: item.upvotes ?? 0,
    downvotes: item.downvotes ?? 0,
    position: item.position,
    added_at: item.addedAt,
    played_at: item.playedAt,
    started_at: item.startedAt,
    title: item.song.title,
    artist: item.song.artist,
    cover_url: item.song.coverUrl,
    duration_ms: item.song.durationMs,
    spotify_uri: item.song.spotifyUri,
    spotify_id: item.song.spotifyId,
    source_type: item.song.sourceType,
    file_url: item.song.fileUrl,
    asset_role: item.song.assetRole,
    added_by_name: item.requester.displayName,
    // Legacy selects user_vote (NULL when absent) only when a user is known.
    ...(userId ? { user_vote: item.votes[0]?.voteType ?? null } : {}),
  };
}

function toQueueItemRow(item: {
  id: string; deviceId: string; songId: string; addedBy: string; queueReason: string; autoplayRadioProfileId: string | null; status: string | null;
  priorityScore: { toString(): string } | null; upvotes: number | null; downvotes: number | null; position: number | null; addedAt: Date | null; playedAt: Date | null; startedAt: Date | null;
}): QueueItemRow {
  return {
    id: item.id, device_id: item.deviceId, song_id: item.songId, added_by: item.addedBy, queue_reason: item.queueReason,
    autoplay_radio_profile_id: item.autoplayRadioProfileId, status: item.status ?? 'pending', priority_score: item.priorityScore?.toString() ?? '0',
    upvotes: item.upvotes ?? 0, downvotes: item.downvotes ?? 0, position: item.position, added_at: item.addedAt, played_at: item.playedAt, started_at: item.startedAt,
  };
}

const queueInclude = (userId?: string) => ({
  song: { select: { title: true, artist: true, coverUrl: true, durationMs: true, spotifyUri: true, spotifyId: true, sourceType: true, fileUrl: true, assetRole: true } },
  requester: { select: { displayName: true } },
  votes: { where: { userId: userId ?? '00000000-0000-0000-0000-000000000000' }, select: { voteType: true }, take: 1 },
});

function credentialValid(stored: StoredCredential, credential: string, now: Date) {
  return Boolean(stored && !stored.revokedAt && stored.expiresAt > now && kioskSecretMatches(stored.credentialHash, credential));
}

function isRetryable(error: unknown, codes: string[]) {
  return typeof error === 'object' && error !== null && 'code' in error && codes.includes(String(error.code));
}

function trackSongData(track: SpotifyTrack) {
  return {
    spotifyId: track.spotify_id, title: track.title.slice(0, 200), artist: track.artist.slice(0, 200), artistId: track.artist_id || null,
    album: track.album?.slice(0, 200) || null, coverUrl: track.cover_url?.slice(0, 500) || null, durationMs: track.duration_ms, isExplicit: track.explicit,
  };
}

async function upsertSpotifySong(tx: Tx, track: SpotifyTrack) {
  return tx.song.upsert({
    where: { spotifyUri: track.spotify_uri },
    create: { spotifyUri: track.spotify_uri, ...trackSongData(track), sourceType: 'spotify', visibility: 'public', assetRole: 'music' },
    update: trackSongData(track),
    select: { id: true },
  });
}

function systemUser(tx: Tx) {
  return tx.user.upsert({ where: { email: SYSTEM_USER_EMAIL }, create: { email: SYSTEM_USER_EMAIL, displayName: 'Radio TEDU', role: 'user', isGuest: false }, update: {}, select: { id: true } });
}

/** Adds a member's rank change to the all-time and the Istanbul-month leaderboards. */
async function addRankScore(tx: Tx, userId: string, delta: number, now: Date) {
  if (!delta) return;
  await tx.user.update({ where: { id: userId }, data: { rankScore: { increment: delta } } });
  await tx.userMonthlyRankScore.upsert({
    where: { userId_yearMonth: { userId, yearMonth: getIstanbulYearMonth(now) } },
    create: { userId, yearMonth: getIstanbulYearMonth(now), score: delta },
    update: { score: { increment: delta }, updatedAt: now },
  });
}

/** Counts a started Spotify autoplay track against its radio profile's least-played rotation. */
async function recordAutoplayStart(tx: Tx, queueItemId: string, now: Date) {
  const item = await tx.queueItem.findUnique({
    where: { id: queueItemId },
    select: { queueReason: true, autoplayRadioProfileId: true, song: { select: { sourceType: true, spotifyUri: true } }, device: { select: { radioProfileId: true } } },
  });
  const radioProfileId = item?.autoplayRadioProfileId ?? item?.device.radioProfileId ?? null;
  if (!item || item.queueReason !== 'autoplay' || item.song.sourceType !== 'spotify' || !item.song.spotifyUri || !radioProfileId) return;
  await tx.radioProfilePlaylistStat.upsert({
    where: { radioProfileId_spotifyUri: { radioProfileId, spotifyUri: item.song.spotifyUri } },
    create: { radioProfileId, spotifyUri: item.song.spotifyUri, playCount: 1, lastPlayedAt: now },
    update: { playCount: { increment: 1 }, lastPlayedAt: now, updatedAt: now },
  });
}

export class PrismaJukeboxRepository implements JukeboxRepository {
  constructor(private readonly client: PrismaClient) {}

  /** Serializable transaction with a bounded retry, replacing the legacy advisory locks. */
  private async serializable<T>(work: (tx: Tx) => Promise<T>, retryCodes = ['P2034']): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.client.$transaction(work, { isolationLevel: 'Serializable' });
      } catch (error) {
        if (!isRetryable(error, retryCodes) || attempt === 2) throw error;
      }
    }
  }

  async connectDevice(input: { deviceCode: string; userId?: string }) {
    const device = await this.client.device.findFirst({
      where: { deviceCode: input.deviceCode.trim().toUpperCase(), isActive: true },
      select: { id: true, deviceCode: true, name: true, location: true, isActive: true, currentSongId: true, lastHeartbeat: true, createdAt: true },
    });
    if (!device) return null;
    if (input.userId) {
      await this.client.deviceSession.upsert({
        where: { userId_deviceId: { userId: input.userId, deviceId: device.id } },
        create: { userId: input.userId, deviceId: device.id },
        update: {},
      });
    }
    return {
      id: device.id,
      device_code: device.deviceCode,
      name: device.name,
      location: device.location,
      is_active: device.isActive === true,
      current_song_id: device.currentSongId,
      last_heartbeat: device.lastHeartbeat,
      created_at: device.createdAt ?? new Date(0),
    };
  }

  async disconnectDevice(input: { deviceId: string; userId: string }) {
    await this.client.deviceSession.deleteMany({ where: { userId: input.userId, deviceId: input.deviceId } });
  }

  async canReadQueue(input: { deviceId: string; userId?: string; isAdmin: boolean; kioskCredential?: string }) {
    const device = await this.client.device.findUnique({ where: { id: input.deviceId }, select: { isActive: true } });
    if (!device?.isActive) return false;
    if (input.isAdmin) return true;
    if (input.userId) {
      const session = await this.client.deviceSession.findUnique({
        where: { userId_deviceId: { userId: input.userId, deviceId: input.deviceId } },
        select: { id: true },
      });
      if (session) return true;
    }
    if (!input.kioskCredential) return false;
    const credential = await this.client.kioskCredential.findUnique({
      where: { deviceId: input.deviceId },
      select: { credentialHash: true, expiresAt: true, revokedAt: true },
    });
    return credentialValid(credential, input.kioskCredential, new Date());
  }

  async readQueue(deviceId: string, userId?: string) {
    const include = queueInclude(userId);
    const [playing, pending] = await Promise.all([
      this.client.queueItem.findMany({ where: { deviceId, status: 'playing' }, include, take: 20 }),
      this.client.queueItem.findMany({
        where: { deviceId, status: 'pending' },
        include,
        orderBy: [{ priorityScore: 'desc' }, { addedAt: 'asc' }],
        take: 200,
      }),
    ]);
    const orderedPending = [...pending].sort((left, right) => {
      const autoplayOrder = Number(left.queueReason === 'autoplay') - Number(right.queueReason === 'autoplay');
      if (autoplayOrder !== 0) return autoplayOrder;
      const scoreOrder = Number(right.priorityScore ?? 0) - Number(left.priorityScore ?? 0);
      if (scoreOrder !== 0) return scoreOrder;
      return (left.addedAt?.getTime() ?? 0) - (right.addedAt?.getTime() ?? 0);
    });
    const rows = [...playing, ...orderedPending].map((item) => toQueueItemRecord(item, userId));
    if (playing.length) return { rows, currentSong: null };

    const device = await this.client.device.findUnique({ where: { id: deviceId }, select: { currentSongId: true } });
    const song = device?.currentSongId
      ? await this.client.song.findUnique({
        where: { id: device.currentSongId },
        select: { id: true, title: true, artist: true, coverUrl: true, durationMs: true, spotifyUri: true, spotifyId: true, sourceType: true, fileUrl: true, assetRole: true },
      })
      : null;
    const currentSong: QueueSongFallback | null = song ? {
      id: song.id,
      song_id: song.id,
      title: song.title,
      artist: song.artist,
      cover_url: song.coverUrl,
      duration_ms: song.durationMs,
      spotify_uri: song.spotifyUri,
      spotify_id: song.spotifyId,
      source_type: song.sourceType,
      file_url: song.fileUrl,
      asset_role: song.assetRole,
      status: 'playing',
      is_autoplay: true,
      added_by_name: 'Radio TEDU (Otomatik)',
    } : null;
    return { rows, currentSong };
  }

  async listRecentPlays(deviceId: string) {
    const items = await this.client.queueItem.findMany({
      where: { deviceId, status: 'played', song: { assetRole: 'music' } },
      orderBy: { playedAt: { sort: 'desc', nulls: 'last' } },
      take: 5,
      select: { playedAt: true, song: { select: { title: true, artist: true, coverUrl: true } }, requester: { select: { displayName: true } } },
    });
    return items.map((item) => ({ title: item.song.title, artist: item.song.artist, cover_url: item.song.coverUrl, added_by_name: item.requester.displayName, played_at: item.playedAt }));
  }

  async updateKioskHeartbeat(input: { deviceId: string; credential: string }) {
    return this.client.$transaction(async (tx) => {
      const [device, stored] = await Promise.all([
        tx.device.findUnique({ where: { id: input.deviceId }, select: { isActive: true, lastHeartbeat: true } }),
        tx.kioskCredential.findUnique({ where: { deviceId: input.deviceId }, select: { credentialHash: true, expiresAt: true, revokedAt: true } }),
      ]);
      const now = new Date();
      if (!device?.isActive || !credentialValid(stored, input.credential, now)) return false;
      if (device.lastHeartbeat && now.getTime() - device.lastHeartbeat.getTime() < 5_000) return true;
      await tx.device.update({ where: { id: input.deviceId }, data: { lastHeartbeat: now } });
      return true;
    }, { isolationLevel: 'Serializable' });
  }

  async getSpotifyRecoveryContext(deviceId: string) {
    const device = await this.client.device.findUnique({
      where: { id: deviceId },
      select: {
        spotifyPlaybackDeviceId: true,
        spotifyPlayerIsActive: true,
        currentSongId: true,
      },
    });
    if (!device) return null;
    const [currentSong, playing] = await Promise.all([
      device.currentSongId
        ? this.client.song.findUnique({ where: { id: device.currentSongId }, select: { sourceType: true, spotifyUri: true, durationMs: true } })
        : null,
      this.client.queueItem.findFirst({ where: { deviceId, status: 'playing' }, orderBy: { startedAt: { sort: 'desc', nulls: 'last' } }, select: { startedAt: true } }),
    ]);
    return {
      currentSong,
      currentStartedAt: playing?.startedAt ?? null,
      targetDeviceId: device.spotifyPlaybackDeviceId,
      targetIsActive: device.spotifyPlayerIsActive,
    };
  }

  async getSpotifyAutoStartContext(deviceId: string) {
    const [device, playing, pendingCount] = await Promise.all([
      this.client.device.findUnique({ where: { id: deviceId }, select: { currentSongId: true, spotifyPlaybackDeviceId: true, spotifyPlayerIsActive: true } }),
      this.client.queueItem.findFirst({ where: { deviceId, status: 'playing' }, select: { id: true } }),
      this.client.queueItem.count({ where: { deviceId, status: 'pending' } }),
    ]);
    if (!device) return null;
    return {
      hasPlaying: Boolean(playing),
      currentSongId: device.currentSongId,
      pendingCount,
      targetDeviceId: device.spotifyPlaybackDeviceId?.trim() || null,
      targetIsActive: device.spotifyPlayerIsActive,
    };
  }

  async finishCurrentTrack(deviceId: string) {
    await this.client.$transaction(async (tx) => {
      const current = await tx.queueItem.findFirst({ where: { deviceId, status: 'playing' }, select: { id: true, queueReason: true, song: { select: { assetRole: true } } } });
      const now = new Date();
      if (current) await tx.queueItem.updateMany({ where: { id: current.id, status: 'playing' }, data: { status: 'played', playedAt: now } });
      await tx.device.updateMany({ where: { id: deviceId }, data: { currentSongId: null } });
      if (!current || !['user', 'admin', 'autoplay'].includes(current.queueReason) || (current.song.assetRole ?? 'music') !== 'music') return;

      const device = await tx.device.findUnique({ where: { id: deviceId }, select: {
        radioProfileId: true, overrideEnabled: true, overrideJingleEveryNSongs: true,
        overrideAdBreakIntervalMinutes: true, lastAdBreakAt: true,
      } });
      if (!device?.radioProfileId) return;
      const profile = await tx.radioProfile.findUnique({ where: { id: device.radioProfileId }, select: { isActive: true, jingleEveryNSongs: true, adBreakIntervalMinutes: true } });
      if (!profile || profile.isActive === false) return;
      const jingleInterval = device.overrideEnabled && device.overrideJingleEveryNSongs !== null
        ? device.overrideJingleEveryNSongs : profile.jingleEveryNSongs;
      const adInterval = device.overrideEnabled && device.overrideAdBreakIntervalMinutes !== null
        ? device.overrideAdBreakIntervalMinutes : profile.adBreakIntervalMinutes;
      const completedCount = await tx.queueItem.count({ where: { deviceId, status: 'played', queueReason: { in: ['user', 'admin', 'autoplay'] }, song: { assetRole: 'music' } } });
      const adDue = Boolean(adInterval && adInterval > 0 && (!device.lastAdBreakAt || now.getTime() - device.lastAdBreakAt.getTime() >= adInterval * 60_000));
      let slotType: 'ad' | 'jingle' | null = null;
      let assets: Array<{ songId: string }> = [];
      if (adDue) {
        slotType = 'ad';
        assets = await tx.radioProfileAsset.findMany({ where: { radioProfileId: device.radioProfileId, slotType: 'ad', song: { sourceType: 'local', visibility: 'hidden', assetRole: 'ad', isBlocked: { not: true }, isActive: { not: false } } }, orderBy: [{ sortOrder: 'asc' }, { song: { title: 'asc' } }], select: { songId: true } });
      } else if (jingleInterval && jingleInterval > 0 && completedCount > 0 && completedCount % jingleInterval === 0) {
        slotType = 'jingle';
        const pool = await tx.radioProfileAsset.findMany({ where: { radioProfileId: device.radioProfileId, slotType: 'jingle', song: { sourceType: 'local', visibility: 'hidden', assetRole: 'jingle', isBlocked: { not: true }, isActive: { not: false } } }, orderBy: [{ sortOrder: 'asc' }, { song: { title: 'asc' } }], select: { songId: true } });
        if (pool.length) assets = [pool[Math.floor(Math.random() * pool.length)]!];
      }
      if (!slotType || assets.length === 0) return;
      const system = await systemUser(tx);
      const pending = await tx.queueItem.aggregate({ where: { deviceId, status: 'pending' }, _max: { priorityScore: true } });
      const basePriority = Number(pending._max.priorityScore ?? 0);
      for (const [index, asset] of assets.entries()) {
        await tx.queueItem.create({ data: { deviceId, songId: asset.songId, addedBy: system.id, queueReason: slotType, priorityScore: basePriority + assets.length - index, status: 'pending' } });
      }
      if (slotType === 'ad') await tx.device.update({ where: { id: deviceId }, data: { lastAdBreakAt: now } });
    }, { isolationLevel: 'Serializable' });
  }

  async getNextPendingTrack(deviceId: string) {
    const item = await this.client.queueItem.findFirst({
      where: { deviceId, status: 'pending' },
      orderBy: [{ priorityScore: 'desc' }, { addedAt: 'asc' }],
      select: { id: true, songId: true, song: { select: { sourceType: true, spotifyUri: true } } },
    });
    return item ? { id: item.id, songId: item.songId, sourceType: item.song.sourceType, spotifyUri: item.song.spotifyUri } : null;
  }

  async startRecoveredTrack(deviceId: string, queueItemId: string, songId: string) {
    return this.client.$transaction(async (tx) => {
      const now = new Date();
      const pending = await tx.queueItem.updateMany({ where: { id: queueItemId, deviceId, songId, status: 'pending' }, data: { status: 'playing', startedAt: now } });
      if (!pending.count) return false;
      await tx.queueItem.updateMany({ where: { deviceId, status: 'playing', id: { not: queueItemId } }, data: { status: 'played', playedAt: now } });
      await tx.device.update({ where: { id: deviceId }, data: { currentSongId: songId, lastHeartbeat: now } });
      await tx.song.update({ where: { id: songId }, data: { playCount: { increment: 1 }, lastPlayedAt: now } });
      await recordAutoplayStart(tx, queueItemId, now);
      return true;
    }, { isolationLevel: 'Serializable' });
  }

  /** Resolves a kiosk-reported id (song id, or queue item id on this device) after checking the kiosk credential. */
  async resolveNowPlayingSong(input: { deviceId: string; credential: string; songId: string }): Promise<NowPlayingSong | 'unauthorized' | 'not_found'> {
    const [device, stored] = await Promise.all([
      this.client.device.findUnique({ where: { id: input.deviceId }, select: { isActive: true } }),
      this.client.kioskCredential.findUnique({ where: { deviceId: input.deviceId }, select: { credentialHash: true, expiresAt: true, revokedAt: true } }),
    ]);
    if (!device?.isActive || !credentialValid(stored, input.credential, new Date())) return 'unauthorized';
    const select = { id: true, sourceType: true, spotifyUri: true } as const;
    const song = await this.client.song.findUnique({ where: { id: input.songId }, select })
      ?? (await this.client.queueItem.findFirst({ where: { id: input.songId, deviceId: input.deviceId }, select: { song: { select } } }))?.song
      ?? null;
    return song ? { songId: song.id, sourceType: song.sourceType, spotifyUri: song.spotifyUri } : 'not_found';
  }

  async updateNowPlaying(input: { deviceId: string; credential: string; songId: string | null }): Promise<'updated' | 'unauthorized' | 'not_found'> {
    const targetSelect = { id: true, songId: true, status: true } as const;
    const resolved = await this.client.$transaction(async (tx) => {
      const [device, stored] = await Promise.all([
        tx.device.findUnique({ where: { id: input.deviceId }, select: { isActive: true } }),
        tx.kioskCredential.findUnique({ where: { deviceId: input.deviceId }, select: { credentialHash: true, expiresAt: true, revokedAt: true } }),
      ]);
      if (!device?.isActive || !credentialValid(stored, input.credential, new Date())) return 'unauthorized' as const;
      if (input.songId === null) return 'completed' as const;
      const byQueueId = await tx.queueItem.findFirst({ where: { id: input.songId, deviceId: input.deviceId, status: { in: ['pending', 'playing'] } }, select: targetSelect });
      const item = byQueueId ?? await tx.queueItem.findFirst({ where: { deviceId: input.deviceId, songId: input.songId, status: { in: ['pending', 'playing'] } }, orderBy: [{ priorityScore: 'desc' }, { addedAt: 'asc' }], select: targetSelect });
      if (item) return { item, songId: item.songId };
      // Legacy also accepts a known song that is not queued (e.g. a current-song fallback) and only moves the device pointer.
      const song = await tx.song.findUnique({ where: { id: input.songId }, select: { id: true } });
      return song ? { item: null, songId: song.id } : 'not_found' as const;
    });
    if (resolved === 'unauthorized' || resolved === 'not_found') return resolved;
    if (resolved === 'completed') {
      await this.finishCurrentTrack(input.deviceId);
      await this.client.device.updateMany({ where: { id: input.deviceId }, data: { lastHeartbeat: new Date() } });
      return 'updated';
    }
    const target = resolved.item;
    // The previous track completes first so radio-profile jingle/ad automation sees it, as in legacy.
    if (target && target.status !== 'playing') await this.finishCurrentTrack(input.deviceId);
    await this.serializable(async (tx) => {
      const now = new Date();
      if (target) {
        await tx.queueItem.updateMany({ where: { deviceId: input.deviceId, status: 'playing', id: { not: target.id } }, data: { status: 'played', playedAt: now } });
        const started = await tx.queueItem.updateMany({ where: { id: target.id, status: { in: ['pending', 'playing'] } }, data: { status: 'playing', startedAt: now } });
        if (started.count && target.status !== 'playing') {
          await tx.song.update({ where: { id: target.songId }, data: { playCount: { increment: 1 }, lastPlayedAt: now } });
          await recordAutoplayStart(tx, target.id, now);
        }
      }
      await tx.device.update({ where: { id: input.deviceId }, data: { currentSongId: resolved.songId, lastHeartbeat: now } });
    });
    return 'updated';
  }

  async adminSkip(deviceId: string) {
    return this.client.$transaction(async (tx) => {
      const current = await tx.queueItem.findFirst({ where: { deviceId, status: 'playing' }, select: { id: true } });
      if (current) await tx.queueItem.update({ where: { id: current.id }, data: { status: 'skipped', playedAt: new Date() } });
      const device = await tx.device.updateMany({ where: { id: deviceId }, data: { currentSongId: null } });
      return { found: device.count > 0, queueItemId: device.count ? current?.id ?? null : null };
    }, { isolationLevel: 'Serializable' });
  }

  async getAutoplayConfig(input: AutoplayAccess) {
    const device = await this.client.device.findFirst({
      where: { id: input.deviceId, isActive: true },
      select: {
        radioProfileId: true,
        overrideEnabled: true,
        overrideAutoplaySpotifyPlaylistUri: true,
        radioProfile: { select: { autoplaySpotifyPlaylistUri: true } },
        kioskCredential: { select: { credentialHash: true, expiresAt: true, revokedAt: true } },
      },
    });
    if (!device || (input.credential !== null && !credentialValid(device.kioskCredential, input.credential, new Date()))) return null;
    const playlistUri = device.overrideEnabled && device.overrideAutoplaySpotifyPlaylistUri
      ? device.overrideAutoplaySpotifyPlaylistUri
      : device.radioProfile?.autoplaySpotifyPlaylistUri ?? null;
    return { radioProfileId: device.radioProfileId, playlistUri };
  }

  async hasPendingItems(deviceId: string) {
    return Boolean(await this.client.queueItem.findFirst({ where: { deviceId, status: 'pending' }, select: { id: true } }));
  }

  async removePendingAutoplay(deviceId: string) {
    await this.client.queueItem.deleteMany({ where: { deviceId, status: 'pending', queueReason: 'autoplay' } });
  }

  /** Re-checks device, credential and the empty queue inside the transaction that inserts the autoplay item. */
  private async autoplayGate(tx: Tx, input: AutoplayAccess) {
    const [device, existing, credential] = await Promise.all([
      tx.device.findFirst({ where: { id: input.deviceId, isActive: true }, select: { id: true } }),
      tx.queueItem.findFirst({ where: { deviceId: input.deviceId, status: 'pending' }, select: { id: true } }),
      tx.kioskCredential.findUnique({ where: { deviceId: input.deviceId }, select: { credentialHash: true, expiresAt: true, revokedAt: true } }),
    ]);
    if (!device || (input.credential !== null && !credentialValid(credential, input.credential, new Date()))) return 'unauthorized' as const;
    return existing ? 'already_queued' as const : null;
  }

  async enqueueAutoplay(input: AutoplayAccess & { radioProfileId: string | null; tracks: SpotifyTrack[] }) {
    if (!input.tracks.length) return { kind: 'empty' as const };
    return this.serializable(async (tx) => {
      const gate = await this.autoplayGate(tx, input);
      if (gate) return { kind: gate };
      let tracks = [...input.tracks];
      if (input.radioProfileId) {
        const stats = await tx.radioProfilePlaylistStat.findMany({ where: { radioProfileId: input.radioProfileId, spotifyUri: { in: tracks.map((track) => track.spotify_uri) } }, select: { spotifyUri: true, playCount: true } });
        const plays = new Map(stats.map((stat) => [stat.spotifyUri, stat.playCount]));
        tracks.sort((a, b) => (plays.get(a.spotify_uri) ?? 0) - (plays.get(b.spotify_uri) ?? 0));
        const leastPlayed = plays.get(tracks[0]!.spotify_uri) ?? 0;
        tracks = tracks.filter((track) => (plays.get(track.spotify_uri) ?? 0) === leastPlayed);
      }
      const track = tracks[Math.floor(Math.random() * tracks.length)]!;
      const song = await upsertSpotifySong(tx, track);
      const system = await systemUser(tx);
      await tx.queueItem.create({ data: { deviceId: input.deviceId, songId: song.id, addedBy: system.id, queueReason: 'autoplay', autoplayRadioProfileId: input.radioProfileId, status: 'pending', priorityScore: 1 } });
      if (input.radioProfileId) await tx.radioProfilePlaylistStat.upsert({
        where: { radioProfileId_spotifyUri: { radioProfileId: input.radioProfileId, spotifyUri: track.spotify_uri } },
        create: { radioProfileId: input.radioProfileId, spotifyUri: track.spotify_uri, playCount: 0 },
        update: {},
      });
      return { kind: 'queued' as const, title: track.title };
    });
  }

  async enqueueLocalAutoplay(input: AutoplayAccess & { radioProfileId: string | null }) {
    return this.serializable(async (tx) => {
      const gate = await this.autoplayGate(tx, input);
      if (gate) return { kind: gate };
      const device = await tx.device.findUnique({ where: { id: input.deviceId }, select: { currentSongId: true } });
      const where = {
        sourceType: 'local', visibility: 'public', fileUrl: { not: null },
        ...(device?.currentSongId ? { id: { not: device.currentSongId } } : {}),
        AND: [
          { assetRole: 'music' },
          { OR: [{ isActive: true }, { isActive: null }] },
          { OR: [{ isBlocked: false }, { isBlocked: null }] },
          { OR: [{ isExplicit: false }, { isExplicit: null }] },
        ],
      };
      // Legacy picks a random eligible local song (ORDER BY RANDOM()); count + skip does the same without raw SQL.
      const total = await tx.song.count({ where });
      if (!total) return { kind: 'empty' as const };
      const candidate = await tx.song.findFirst({ where, select: { id: true, title: true }, orderBy: { id: 'asc' }, skip: Math.floor(Math.random() * total) });
      if (!candidate) return { kind: 'empty' as const };
      const system = await systemUser(tx);
      await tx.queueItem.create({ data: { deviceId: input.deviceId, songId: candidate.id, addedBy: system.id, queueReason: 'autoplay', autoplayRadioProfileId: input.radioProfileId, status: 'pending', priorityScore: 1 } });
      return { kind: 'queued' as const, title: candidate.title };
    });
  }

  async getQueueWriter(input: { deviceId: string; userId: string }): Promise<QueueWriter> {
    const [session, user] = await Promise.all([
      this.client.deviceSession.findUnique({ where: { userId_deviceId: { userId: input.userId, deviceId: input.deviceId } }, select: { id: true } }),
      this.client.user.findUnique({ where: { id: input.userId }, select: { role: true, isGuest: true } }),
    ]);
    if (!session) return { kind: 'no_session' };
    if (!user) return { kind: 'user_not_found' };
    return { kind: 'ok', role: (user.role ?? 'user').toLowerCase(), isGuest: user.isGuest === true || user.role?.toLowerCase() === 'guest' };
  }

  async addSong(input: { deviceId: string; userId: string; songId?: string; spotifyTrack?: SpotifyTrack; guestFingerprint?: string }): Promise<AddSongResult> {
    return this.serializable(async (tx): Promise<AddSongResult> => {
      const now = new Date();
      const [device, session, user] = await Promise.all([
        tx.device.findFirst({ where: { id: input.deviceId, isActive: true }, select: { id: true } }),
        tx.deviceSession.findUnique({ where: { userId_deviceId: { userId: input.userId, deviceId: input.deviceId } }, select: { id: true } }),
        tx.user.findUnique({ where: { id: input.userId }, select: { role: true, isGuest: true } }),
      ]);
      if (!device) return { kind: 'not_found' };
      if (!session) return { kind: 'forbidden' };
      if (!user) return { kind: 'user_not_found' };
      const role = (user.role ?? 'user').toLowerCase();
      const isGuest = user.isGuest === true || role === 'guest';
      const admin = role === 'admin';

      let songId = input.songId;
      if (input.spotifyTrack) songId = (await upsertSpotifySong(tx, input.spotifyTrack)).id;
      if (!songId) return { kind: 'song_not_found' };
      const song = await tx.song.findUnique({ where: { id: songId }, select: { id: true, title: true, artist: true, artistId: true, spotifyUri: true, visibility: true, assetRole: true, sourceType: true, isActive: true, isBlocked: true, isExplicit: true } });
      if (!song) return { kind: 'song_not_found' };
      const sourceType = song.sourceType === 'spotify' ? 'spotify' as const : 'local' as const;
      if (!admin && sourceType === 'local' && (song.visibility === 'hidden' || song.assetRole !== 'music')) return { kind: 'hidden' };
      // Refactor addition kept: blocked, inactive or explicit catalog rows, and local songs by blocked artists/keywords, cannot be queued by members.
      if (song.isActive === false || song.isBlocked === true || (!admin && song.isExplicit === true)) return { kind: 'moderated' };
      if (!admin && sourceType === 'local') {
        const [blockedArtist, keywords] = await Promise.all([
          tx.blockedArtist.findFirst({ where: { OR: [
            ...(song.artistId ? [{ spotifyArtistId: song.artistId }] : []),
            { artistName: { equals: song.artist, mode: 'insensitive' } },
          ] }, select: { id: true } }),
          tx.blockedKeyword.findMany({ select: { word: true } }),
        ]);
        const songText = `${song.title} ${song.artist}`.toLocaleLowerCase('tr-TR');
        if (blockedArtist || keywords.some(({ word }) => word && songText.includes(word.trim().toLocaleLowerCase('tr-TR')))) return { kind: 'moderated' };
      }

      // Members (role "user") share a 5-adds-per-6-hours quota across every kiosk.
      const quotaWindow = role === 'user'
        ? await tx.memberSongQuotaWindow.findUnique({ where: { userId: input.userId }, select: { windowStartedAt: true, songsAdded: true } })
        : null;
      const quotaBlock = getMemberSongQuotaBlock(quotaWindow, now);
      if (quotaBlock) return { kind: 'member_quota', resetsAt: quotaBlock.resetsAt };

      const fingerprint = input.guestFingerprint?.trim().slice(0, 255);
      const dayKey = new Date(`${getIstanbulDayKey(now)}T00:00:00.000Z`);
      if (isGuest && !fingerprint) return { kind: 'fingerprint_required' };
      if (isGuest && fingerprint) {
        const usage = await tx.guestDailySongLimit.findUnique({ where: { fingerprint_dayKey: { fingerprint, dayKey } }, select: { songsAdded: true } });
        if ((usage?.songsAdded ?? 0) >= 1) return { kind: 'guest_limit' };
      }

      const [duplicate, recentlyPlayed] = await Promise.all([
        tx.queueItem.findFirst({ where: { deviceId: input.deviceId, songId, status: 'pending' }, select: { id: true } }),
        tx.queueItem.findFirst({ where: { deviceId: input.deviceId, songId, status: 'played', playedAt: { gt: new Date(now.getTime() - RECENTLY_PLAYED_WINDOW_MS) } }, select: { id: true } }),
      ]);
      if (!admin && duplicate) return { kind: 'duplicate' };
      if (!admin && recentlyPlayed) return { kind: 'recently_played' };

      const item = await tx.queueItem.create({ data: { deviceId: input.deviceId, songId, addedBy: input.userId, queueReason: admin ? 'admin' : 'user', status: 'pending', priorityScore: 0 } });
      await tx.user.update({ where: { id: input.userId }, data: { totalSongsAdded: { increment: 1 } } });
      if (isGuest && fingerprint) {
        await tx.guestDailySongLimit.upsert({
          where: { fingerprint_dayKey: { fingerprint, dayKey } },
          create: { fingerprint, dayKey, songsAdded: 1 },
          update: { songsAdded: { increment: 1 }, updatedAt: now },
        });
      } else if (!isGuest) {
        await addRankScore(tx, input.userId, QUEUE_ADD_RANK_BONUS, now);
      }
      if (role === 'user') {
        const next = nextMemberSongQuotaWindow(quotaWindow, now);
        await tx.memberSongQuotaWindow.upsert({
          where: { userId: input.userId },
          create: { userId: input.userId, windowStartedAt: next.windowStartedAt, songsAdded: next.songsAdded, updatedAt: now },
          update: { windowStartedAt: next.windowStartedAt, songsAdded: next.songsAdded, updatedAt: now },
        });
      }
      return { kind: 'created', item: toQueueItemRow(item), songId, sourceType, spotifyUri: song.spotifyUri };
    }, ['P2034', 'P2002']);
  }

  async vote(input: { userId: string; deviceId: string; queueItemId?: string; songId?: string; vote: -1 | 1; isSuper?: boolean }): Promise<VoteResult> {
    return this.serializable(async (tx): Promise<VoteResult> => {
      const [device, session, user] = await Promise.all([
        tx.device.findFirst({ where: { id: input.deviceId, isActive: true }, select: { id: true } }),
        tx.deviceSession.findUnique({ where: { userId_deviceId: { userId: input.userId, deviceId: input.deviceId } }, select: { id: true } }),
        tx.user.findUnique({ where: { id: input.userId }, select: { id: true, isGuest: true, role: true } }),
      ]);
      if (!device || !session) return { kind: 'forbidden' };
      if (!user) return { kind: 'user_not_found' };
      const isGuest = user.isGuest === true || user.role?.toLowerCase() === 'guest';
      if (input.isSuper && isGuest) return { kind: 'supervote_guest' };
      const voteTime = new Date();
      const claimSupervote = async () => {
        if (!input.isSuper) return true;
        // Guarded update: only one supervote per Istanbul calendar day can win.
        const claimed = await tx.user.updateMany({ where: { id: input.userId, isGuest: false, OR: [{ lastSuperVoteAt: null }, { lastSuperVoteAt: { lt: getIstanbulStartOfDay(voteTime) } }] }, data: { lastSuperVoteAt: voteTime } });
        return claimed.count === 1;
      };

      const targetId = input.queueItemId ?? null;
      if (!targetId) {
        const song = input.songId ? await tx.song.findUnique({ where: { id: input.songId }, select: { id: true, isActive: true, isBlocked: true } }) : null;
        if (!song || song.isActive === false || song.isBlocked === true) return { kind: 'not_found' };
        if (!await claimSupervote()) return { kind: 'supervote_used' };
        const scoreDelta = getSongScoreDelta('none', resolveFinalQueueVoteKind({ previousVote: 0, requestedVote: input.vote, isSuper: input.isSuper }));
        await tx.song.update({ where: { id: song.id }, data: { score: { increment: scoreDelta } } });
        return { kind: 'direct', scoreDelta };
      }

      const item = await tx.queueItem.findFirst({ where: { id: targetId, deviceId: input.deviceId }, select: { id: true, deviceId: true, songId: true, status: true, addedBy: true } });
      if (!item) return { kind: 'not_found' };
      const previous = await tx.vote.findUnique({ where: { queueItemId_userId: { queueItemId: targetId, userId: input.userId } }, select: { voteType: true } });
      const previousVote = previous?.voteType ?? 0;
      if (!await claimSupervote()) return { kind: 'supervote_used' };
      const nextKind = resolveFinalQueueVoteKind({ previousVote, requestedVote: input.vote, isSuper: input.isSuper });
      const storedValue = getStoredVoteValue(nextKind);
      if (nextKind === 'none') await tx.vote.deleteMany({ where: { queueItemId: targetId, userId: input.userId } });
      else await tx.vote.upsert({ where: { queueItemId_userId: { queueItemId: targetId, userId: input.userId } }, create: { queueItemId: targetId, userId: input.userId, voteType: storedValue }, update: { voteType: storedValue } });
      const votes = await tx.vote.findMany({ where: { queueItemId: targetId }, select: { voteType: true } });
      const upvotes = votes.reduce((sum, vote) => sum + Math.max(vote.voteType, 0), 0);
      const downvotes = votes.reduce((sum, vote) => sum + Math.abs(Math.min(vote.voteType, 0)), 0);
      const score = upvotes - downvotes;
      await tx.song.update({ where: { id: item.songId }, data: { score: { increment: getSongScoreDelta(previousVote, nextKind) } } });
      const rankDelta = getRequesterRankDelta(previousVote, nextKind);
      if (rankDelta) {
        const requester = await tx.user.findUnique({ where: { id: item.addedBy }, select: { isGuest: true } });
        if (requester && !requester.isGuest) await addRankScore(tx, item.addedBy, rankDelta, voteTime);
      }
      const skip = buildQueueVoteSkipDecision({ status: item.status, songScore: score });
      await tx.queueItem.update({ where: { id: item.id }, data: { upvotes, downvotes, priorityScore: score, ...(skip ? { status: 'skipped' } : {}) } });
      if (skip?.clearCurrentSong) await tx.device.update({ where: { id: item.deviceId }, data: { currentSongId: null } });
      return { kind: 'voted', upvotes, downvotes, score, deviceId: item.deviceId, userVote: storedValue, skipped: Boolean(skip), playing: item.status === 'playing' };
    }, ['P2034', 'P2002']);
  }
}
