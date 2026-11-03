import type { RequestHandler, Response } from 'express';
import { AppError, NotFoundError, UnauthorizedError } from '../../core/errors/app-error.js';
import type { GamificationService } from './gamification.service.js';
import {
  emptyBodySchema,
  gameScoreSubmissionSchema,
  listeningHeartbeatSchema,
  qrClaimSchema,
  uuidSchema,
} from './gamification.schema.js';

// Same envelope as the legacy `sendSuccess` helper.
const sendSuccess = (res: Response, data: unknown, message: string, status = 200) =>
  res.status(status).json({ success: true, data, message });

const invalid = (message: string, code: string) => new AppError(message, 400, code);

export function createGamificationController(service: GamificationService) {
  const me: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    try { return sendSuccess(res, await service.getProfile(req.user.userId), 'Gamification profile fetched'); }
    catch (error) { return next(error); }
  };

  const home: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    try { return sendSuccess(res, await service.getHome(req.user.userId), 'Gamification home fetched'); }
    catch (error) { return next(error); }
  };

  const market: RequestHandler = async (_req, res, next) => {
    try { return sendSuccess(res, await service.listMarket(), 'Market fetched'); }
    catch (error) { return next(error); }
  };

  const redeem: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    const itemId = uuidSchema.safeParse(req.params.itemId);
    if (!itemId.success || !emptyBodySchema.safeParse(req.body ?? {}).success) {
      return next(invalid('Invalid market redemption request', 'INVALID_MARKET_REDEMPTION'));
    }
    try { return sendSuccess(res, await service.redeemMarketItem(req.user.userId, itemId.data), 'Market item redeemed', 201); }
    catch (error) { return next(error); }
  };

  const events: RequestHandler = async (_req, res, next) => {
    try { return sendSuccess(res, await service.listEvents(), 'Events fetched'); }
    catch (error) { return next(error); }
  };

  const myTickets: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    try { return sendSuccess(res, await service.listTickets(req.user.userId), 'Tickets fetched'); }
    catch (error) { return next(error); }
  };

  const registerEvent: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    const eventId = uuidSchema.safeParse(req.params.eventId);
    if (!eventId.success || !emptyBodySchema.safeParse(req.body ?? {}).success) {
      return next(invalid('Invalid event registration request', 'INVALID_EVENT_REGISTRATION'));
    }
    try { return sendSuccess(res, await service.registerForEvent(req.user.userId, eventId.data), 'Event registration saved', 201); }
    catch (error) { return next(error); }
  };

  const claimQr: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    const parsed = qrClaimSchema.safeParse(req.body);
    if (!parsed.success) return next(invalid('Invalid QR reward token', 'INVALID_QR_TOKEN'));
    try { return sendSuccess(res, await service.claimQrReward(req.user.userId, parsed.data.code), 'QR reward claimed', 201); }
    catch (error) { return next(error); }
  };

  const issueQrToken: RequestHandler = async (req, res, next) => {
    const rewardId = uuidSchema.safeParse(req.params.rewardId);
    if (!rewardId.success) return next(invalid('Invalid QR reward ID', 'INVALID_QR_REWARD_ID'));
    try { return sendSuccess(res, await service.issueQrRewardToken(rewardId.data), 'QR reward token issued'); }
    catch (error) { return next(error); }
  };

  const games: RequestHandler = async (_req, res, next) => {
    try { return sendSuccess(res, await service.listGames(), 'Games fetched'); }
    catch (error) { return next(error); }
  };

  const startGameSession: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    const gameId = uuidSchema.safeParse(req.params.gameId);
    if (!gameId.success || !emptyBodySchema.safeParse(req.body ?? {}).success) {
      return next(invalid('Invalid game session request', 'INVALID_GAME_SESSION_REQUEST'));
    }
    try { return sendSuccess(res, await service.startGameSession(req.user.userId, gameId.data), 'Game session started', 201); }
    catch (error) { return next(error); }
  };

  const submitGameScore: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    const parsed = gameScoreSubmissionSchema.safeParse(req.body);
    if (!parsed.success) return next(invalid('Invalid game score submission', 'INVALID_GAME_SCORE_SUBMISSION'));
    // A malformed id cannot match a game; legacy surfaced the database cast error as a 500 instead.
    const gameId = uuidSchema.safeParse(req.params.gameId);
    if (!gameId.success) return next(new NotFoundError('Game not found'));
    try {
      const result = await service.submitGameScore(req.user.userId, gameId.data, { score: parsed.data.score, sessionId: parsed.data.session_id });
      return sendSuccess(res, result, 'Game score submitted', 201);
    } catch (error) { return next(error); }
  };

  const listeningHeartbeat: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    const parsed = listeningHeartbeatSchema.safeParse(req.body);
    if (!parsed.success) return next(invalid('Invalid listening heartbeat', 'INVALID_LISTENING_HEARTBEAT'));
    try {
      const result = await service.recordListeningHeartbeat(req.user.userId, {
        contentType: parsed.data.content_type,
        contentId: parsed.data.content_id ?? null,
        contentTitle: parsed.data.content_title ?? null,
      });
      return sendSuccess(res, result, 'Listening heartbeat saved');
    } catch (error) { return next(error); }
  };

  return {
    me, home, market, redeem, events, myTickets, registerEvent, claimQr, issueQrToken, games, startGameSession, submitGameScore, listeningHeartbeat,
  };
}
