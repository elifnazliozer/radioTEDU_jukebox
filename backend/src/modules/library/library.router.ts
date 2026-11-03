import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createRequireAuth } from '../../core/auth/auth.middleware.js';
import type { Environment } from '../../core/config/env.js';
import { AppError, UnauthorizedError } from '../../core/errors/app-error.js';
import type { LibraryService } from './library.service.js';
import { createLibraryController } from './library.controller.js';

// Library endpoints reject cookie-only sessions: an explicit single Bearer token is required.
const requireBearer: RequestHandler = (req, _res, next) => {
  const authorization = String(req.get('authorization') ?? '').trim();
  const separator = authorization.indexOf(' ');
  const scheme = separator < 0 ? '' : authorization.slice(0, separator);
  const token = separator < 0 ? '' : authorization.slice(separator + 1).trim();
  if (scheme.toLowerCase() !== 'bearer' || !token || token.includes(' ')) {
    next(new UnauthorizedError('Bearer token required'));
    return;
  }
  next();
};

/**
 * Member library routes, mounted under `/profile` next to the users module's legacy profile router.
 * Guards are attached per route (not `router.use`) so unmatched `/profile/*` requests fall through
 * to the other router untouched.
 */
export function createLibraryRouter(service: LibraryService, environment: Environment) {
  const router = Router();
  const controller = createLibraryController(service);
  const auth = [
    requireBearer,
    createRequireAuth(environment.JWT_SECRET, environment.JWT_ISSUER, environment.JWT_AUDIENCE, environment.JWT_ALLOW_LEGACY_TOKENS),
  ];
  router.get('/library', ...auth, controller.library);
  router.put('/favorites/:kind/:contentId', ...auth, controller.saveFavorite);
  router.delete('/favorites/:kind/:contentId', ...auth, controller.removeFavorite);
  router.put('/progress/:episodeId', ...auth, controller.saveProgress);
  router.get('/history', ...auth, controller.history);
  // History rows are append-only; cap writes per user so a client cannot flood the table.
  const historyWriteLimit = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `library-history:user:${req.user?.userId ?? 'anonymous'}`,
    handler: (_req, _res, next) => next(new AppError('Too many requests', 429, 'RATE_LIMITED')),
  });
  router.post('/history', ...auth, historyWriteLimit, controller.recordHistory);
  router.delete('/history', ...auth, controller.clearHistory);
  return router;
}
