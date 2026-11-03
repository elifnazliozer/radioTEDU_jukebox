import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createRequireAuth } from '../../core/auth/auth.middleware.js';
import type { Environment } from '../../core/config/env.js';
import { AppError, ForbiddenError } from '../../core/errors/app-error.js';
import type { GamificationService } from './gamification.service.js';
import { createGamificationController } from './gamification.controller.js';

// Legacy `writeRateLimit` (30/min) and `heartbeatRateLimit` (1/min), both keyed by the authenticated user.
function createUserRateLimit(name: string, limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `${name}:user:${req.user?.userId ?? 'anonymous'}`,
    handler: (_req, _res, next) => {
      next(new AppError('Too many requests', 429, 'RATE_LIMITED'));
    },
  });
}

const requireRegisteredAccount: RequestHandler = (req, _res, next) => {
  if (req.user?.roles.includes('GUEST')) {
    next(new ForbiddenError('Account required'));
    return;
  }
  next();
};

export function createGamificationRouter(service: GamificationService, environment: Environment) {
  const router = Router();
  const controller = createGamificationController(service);
  const writeLimit = createUserRateLimit('write', 30);
  const heartbeatLimit = createUserRateLimit('heartbeat', 1);
  router.use(createRequireAuth(environment.JWT_SECRET, environment.JWT_ISSUER, environment.JWT_AUDIENCE, environment.JWT_ALLOW_LEGACY_TOKENS));
  router.get('/me', controller.me);
  router.get('/home', controller.home);
  router.get('/market', controller.market);
  router.post('/market/:itemId/redeem', writeLimit, requireRegisteredAccount, controller.redeem);
  router.get('/events', controller.events);
  router.get('/events/my-tickets', controller.myTickets);
  router.post('/events/:eventId/register', writeLimit, requireRegisteredAccount, controller.registerEvent);
  router.post('/events/qr/claim', writeLimit, requireRegisteredAccount, controller.claimQr);
  router.get('/games', controller.games);
  router.post('/games/:gameId/sessions', writeLimit, requireRegisteredAccount, controller.startGameSession);
  router.post('/games/:gameId/score', writeLimit, requireRegisteredAccount, controller.submitGameScore);
  router.post('/listening/heartbeat', heartbeatLimit, requireRegisteredAccount, controller.listeningHeartbeat);
  return router;
}
