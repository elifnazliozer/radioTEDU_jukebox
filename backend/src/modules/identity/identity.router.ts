import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Environment } from '../../core/config/env.js';
import { AppError } from '../../core/errors/app-error.js';
import { createRequireAuth } from '../../core/auth/auth.middleware.js';
import { createIdentityController } from './identity.controller.js';
import { guestRequestSchema, loginRequestSchema, refreshRequestSchema, registerRequestSchema } from './identity.schema.js';
import type { IdentityService } from './identity.service.js';

const emptyQuerySchema = z.strictObject({});

// Validation failures keep the legacy status, message and code per endpoint
// (for example, a malformed login body is a 401 INVALID_CREDENTIALS, not a 400).
function validate(part: 'body' | 'query', schema: z.ZodType, error: () => AppError): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(part === 'body' ? req.body ?? {} : req.query);
    if (!result.success) {
      next(error());
      return;
    }
    req.validated = { ...req.validated, [part]: result.data };
    next();
  };
}

export function createIdentityRouter(service: IdentityService, environment: Environment) {
  const router = Router();
  const controller = createIdentityController(service, environment);
  const authRateLimit = rateLimit({ windowMs: 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false });
  const guestRateLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 3, standardHeaders: 'draft-8', legacyHeaders: false });
  const requireAuth = createRequireAuth(environment.JWT_SECRET, environment.JWT_ISSUER, environment.JWT_AUDIENCE, environment.JWT_ALLOW_LEGACY_TOKENS);
  const emptyQuery = (message: string, code: string, status = 400) => validate('query', emptyQuerySchema, () => new AppError(message, status, code));

  router.post('/register', authRateLimit,
    emptyQuery('Invalid registration query', 'INVALID_REGISTRATION'),
    validate('body', registerRequestSchema, () => new AppError('Invalid registration payload', 400, 'INVALID_REGISTRATION')),
    controller.register);
  router.post('/login', authRateLimit,
    emptyQuery('Invalid login query', 'INVALID_CREDENTIALS'),
    validate('body', loginRequestSchema, () => new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS')),
    controller.login);
  router.post('/guest', guestRateLimit,
    emptyQuery('Invalid guest query', 'INVALID_GUEST_PROFILE'),
    validate('body', guestRequestSchema, () => new AppError('Invalid guest profile payload', 400, 'INVALID_GUEST_PROFILE')),
    controller.guest);
  router.post('/refresh', authRateLimit,
    emptyQuery('Invalid refresh query', 'INVALID_REFRESH_TOKEN'),
    validate('body', refreshRequestSchema, () => new AppError('Refresh token required', 400, 'INVALID_REFRESH_TOKEN')),
    controller.refresh);
  router.post('/logout',
    emptyQuery('Invalid logout request', 'INVALID_LOGOUT_REQUEST'),
    validate('body', refreshRequestSchema, () => new AppError('Invalid logout request', 400, 'INVALID_LOGOUT_REQUEST')),
    controller.logout);
  router.get('/me', requireAuth, emptyQuery('Unexpected profile query parameters', 'INVALID_QUERY'), controller.me);

  return router;
}
