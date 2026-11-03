import type { RequestHandler, Response } from 'express';
import { AppError, ValidationError } from '../../core/errors/app-error.js';
import type { AuthPrincipal } from '../../core/auth/auth.types.js';
import { adminSkipBodySchema, connectBodySchema, disconnectBodySchema, emptyQuerySchema, kioskAutoplayBodySchema, kioskHeartbeatBodySchema, kioskNowPlayingBodySchema, queueAddBodySchema, queueParamsSchema, queueVoteBodySchema } from './jukebox.schema.js';
import type { JukeboxService } from './jukebox.service.js';
import { MEMBER_SONG_QUOTA_MESSAGE } from './jukebox-scoring.js';

/** Legacy `sendError` envelope, which the kiosk and controller read (`error`, `code`). */
function sendLegacyError(res: Response, status: number, error: string, code?: string) {
  return res.status(status).json({ success: false, error, ...(code ? { code } : {}) });
}

export function createJukeboxController(service: JukeboxService) {
  const kioskHeartbeat: RequestHandler = async (req, res, next) => {
    const body = kioskHeartbeatBodySchema.safeParse(req.body);
    const credential = req.get('x-kiosk-credential')?.trim() || body.data?.device_pwd;
    if (!body.success || !credential || !emptyQuerySchema.safeParse(req.query).success) return next(new ValidationError('Invalid kiosk heartbeat request'));
    try { await service.kioskHeartbeat({ deviceId: body.data.device_id, credential }); return res.json({ success: true, data: null, message: 'Kiosk heartbeat updated' }); } catch (e) { return next(e); }
  };

  const kioskNowPlaying: RequestHandler = async (req, res, next) => {
    const body = kioskNowPlayingBodySchema.safeParse(req.body);
    const credential = req.get('x-kiosk-credential')?.trim() || body.data?.device_pwd;
    if (!body.success || !credential || !emptyQuerySchema.safeParse(req.query).success) return next(new ValidationError('Invalid now-playing update'));
    try {
      await service.updateNowPlaying({ deviceId: body.data.device_id, credential, songId: body.data.song_id });
      if (body.data.song_id === null) return res.json({ success: true });
      return res.json({ success: true, data: null, message: 'Now playing updated' });
    } catch (e) {
      // The kiosk shows its Spotify setup overlay from `error`.
      if (e instanceof AppError && e.code === 'SPOTIFY_AUTH_REQUIRED') return sendLegacyError(res, 503, e.message);
      return next(e);
    }
  };
  const autoplayTrigger: RequestHandler = async (req, res, next) => {
    const body = kioskAutoplayBodySchema.safeParse(req.body);
    const credential = req.get('x-kiosk-credential')?.trim() || body.data?.device_pwd;
    if (!body.success || !credential || !emptyQuerySchema.safeParse(req.query).success) return next(new ValidationError('Invalid autoplay request'));
    try {
      const result = await service.triggerAutoplay({ deviceId: body.data.device_id, credential });
      if (result.kind === 'queued') return res.json({ success: true, data: { song_title: result.title }, message: 'Autoplay song added to pending' });
      if (result.kind === 'already_queued') return sendLegacyError(res, 400, 'Queue not empty');
      return res.json({ success: true, data: { skipped: true }, message: 'Autoplay skipped' });
    } catch (error) { return next(error); }
  };
  const adminSkip: RequestHandler = async (req, res, next) => {
    const body = adminSkipBodySchema.safeParse(req.body);
    if (!body.success || !emptyQuerySchema.safeParse(req.query).success) return next(new ValidationError('Invalid skip request'));
    try {
      const result = await service.adminSkip(body.data.device_id);
      res.locals.adminAudit = { action: 'JUKEBOX_SKIP', entityType: 'queue_item', entityId: result.queueItemId, metadata: { deviceId: result.deviceId } };
      return res.json({ success: true, data: null, message: 'Song skipped by admin' });
    } catch (e) { return next(e); }
  };
  const addSong: RequestHandler = async (req, res, next) => {
    const parsed = queueAddBodySchema.safeParse(req.body);
    if (!parsed.success || !emptyQuerySchema.safeParse(req.query).success) return sendLegacyError(res, 400, 'Invalid queue request', 'INVALID_QUEUE_REQUEST');
    if (!req.user) return res.status(401).json({ success: false, error: 'Authentication required to add songs' });
    try {
      const result = await service.addSong({ deviceId: parsed.data.device_id, songId: parsed.data.song_id, spotifyUri: parsed.data.spotify_uri, userId: req.user.userId, guestFingerprint: req.get('x-guest-fingerprint')?.trim() });
      switch (result.kind) {
        case 'created': return res.status(201).json({ success: true, data: { ...result.item, auto_started: result.autoStarted }, message: 'Song added to queue' });
        case 'forbidden': return sendLegacyError(res, 403, 'Session required for this device', 'SESSION_REQUIRED');
        case 'not_found': return sendLegacyError(res, 404, 'Device not found');
        case 'user_not_found': return sendLegacyError(res, 404, 'User not found');
        case 'song_not_found': return sendLegacyError(res, 404, 'Song not found');
        case 'hidden': return sendLegacyError(res, 403, 'Hidden local assets cannot be queued by non-admin users');
        case 'rejected': return sendLegacyError(res, 403, result.reason, result.reason);
        case 'moderated': return sendLegacyError(res, 403, 'Song is blocked by content moderation');
        case 'member_quota': return res.status(403).json({ success: false, error: MEMBER_SONG_QUOTA_MESSAGE, code: 'MEMBER_SONG_QUOTA_REACHED', resets_at: result.resetsAt.toISOString() });
        case 'fingerprint_required': return sendLegacyError(res, 400, 'Guest fingerprint required', 'GUEST_FINGERPRINT_REQUIRED');
        case 'guest_limit': return sendLegacyError(res, 403, 'Guest daily song limit reached', 'GUEST_LIMIT_REACHED');
        case 'duplicate': return sendLegacyError(res, 400, 'Song is already in queue');
        case 'recently_played': return sendLegacyError(res, 400, 'Song played recently', 'SONG_PLAYED_RECENTLY');
      }
    } catch (error) { return next(error); }
  };

  const vote: RequestHandler = async (req, res, next) => {
    const parsed = queueVoteBodySchema.safeParse(req.body);
    if (!parsed.success || !emptyQuerySchema.safeParse(req.query).success) return sendLegacyError(res, 400, 'Invalid vote request', 'INVALID_VOTE_REQUEST');
    if (!req.user) return res.status(401).json({ success: false, error: 'Authentication required to vote' });
    try {
      const result = await service.vote({ userId: req.user.userId, deviceId: parsed.data.device_id, ...(parsed.data.queue_item_id ? { queueItemId: parsed.data.queue_item_id } : {}), ...(parsed.data.song_id ? { songId: parsed.data.song_id } : {}), vote: parsed.data.vote, isSuper: parsed.data.is_super });
      switch (result.kind) {
        case 'not_found': return sendLegacyError(res, 404, 'Item not found');
        case 'forbidden': return sendLegacyError(res, 403, 'Session required for this device', 'SESSION_REQUIRED');
        case 'user_not_found': return sendLegacyError(res, 404, 'User not found');
        case 'supervote_guest': return sendLegacyError(res, 403, 'Supervote requires a registered account');
        case 'supervote_used': return sendLegacyError(res, 403, 'Daily supervote already used', 'SUPER_VOTE_COOLDOWN');
        case 'direct': return res.json({ success: true, data: { score_updated: true, song_score_delta: result.scoreDelta }, message: 'Vote cast on song' });
        case 'voted': {
          const totals = { upvotes: result.upvotes, downvotes: result.downvotes, song_score: result.score, user_vote: result.userVote };
          if (result.skipped) return res.json({ success: true, data: { skipped: true, ...totals }, message: 'Song skipped by score threshold' });
          return res.json({ success: true, data: totals, message: 'Vote cast successfully' });
        }
      }
    } catch (error) { return next(error); }
  };
  const connect: RequestHandler = async (req, res, next) => {
    const body = connectBodySchema.safeParse(req.body);
    if (!body.success || !emptyQuerySchema.safeParse(req.query).success) return next(new ValidationError('Invalid connect request'));
    const principal = req.user as AuthPrincipal | undefined;
    try {
      const result = await service.connect({ deviceCode: body.data.device_code, userId: principal?.userId });
      if (!result) return res.status(404).json({ success: false, error: 'Device not found' });
      return res.json({ success: true, data: result, message: 'Connected to device' });
    } catch (error) { return next(error); }
  };

  const disconnect: RequestHandler = async (req, res, next) => {
    const body = disconnectBodySchema.safeParse(req.body);
    const principal = req.user as AuthPrincipal | undefined;
    if (!body.success || !emptyQuerySchema.safeParse(req.query).success) return next(new ValidationError('Invalid device ID'));
    if (!principal) return res.status(401).json({ success: false, error: 'Unauthorized' });
    try {
      await service.disconnect({ deviceId: body.data.device_id, userId: principal.userId });
      return res.json({ success: true, data: null, message: 'Disconnected from device' });
    } catch (error) { return next(error); }
  };

  const queue: RequestHandler = async (req, res, next) => {
    const params = queueParamsSchema.safeParse(req.params);
    if (!params.success || !emptyQuerySchema.safeParse(req.query).success) {
      return next(new ValidationError('Invalid queue request'));
    }
    const principal = req.user as AuthPrincipal | undefined;
    try {
      const state = await service.getQueue({
        deviceId: params.data.deviceId,
        userId: principal?.userId,
        isAdmin: principal?.roles.includes('ADMIN') ?? false,
        kioskCredential: req.get('x-kiosk-credential')?.trim(),
      });
      return res.json(state);
    } catch (error) {
      // The controller reconnects automatically on `code: SESSION_REQUIRED`.
      if (error instanceof AppError && error.code === 'SESSION_REQUIRED') return sendLegacyError(res, 403, error.message, error.code);
      return next(error);
    }
  };

  const recentPlays: RequestHandler = async (req, res, next) => {
    const params = queueParamsSchema.safeParse(req.params);
    if (!params.success) return sendLegacyError(res, 400, 'Invalid device ID');
    if (!emptyQuerySchema.safeParse(req.query).success) return sendLegacyError(res, 400, 'Unexpected recent-plays query parameters', 'INVALID_QUERY');
    const principal = req.user as AuthPrincipal | undefined;
    try {
      const items = await service.getRecentPlays({ deviceId: params.data.deviceId, userId: principal?.userId, kioskCredential: req.get('x-kiosk-credential')?.trim() });
      return res.json({ success: true, data: { items }, message: 'Recent plays fetched' });
    } catch (error) {
      if (error instanceof AppError && error.code === 'SESSION_REQUIRED') return sendLegacyError(res, 403, error.message, error.code);
      return next(error);
    }
  };
  return { queue, recentPlays, connect, disconnect, addSong, vote, kioskHeartbeat, kioskNowPlaying, autoplayTrigger, adminSkip };
}
