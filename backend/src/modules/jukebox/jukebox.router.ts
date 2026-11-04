import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { createOptionalAuth } from '../../core/auth/auth.middleware.js';
import type { Environment } from '../../core/config/env.js';
import type { JukeboxService } from './jukebox.service.js';
import { createJukeboxController } from './jukebox.controller.js';

export function createJukeboxRouter(service: JukeboxService, environment: Environment) {
  const router = Router();
  router.use(createOptionalAuth(environment.JWT_SECRET, environment.JWT_ISSUER, environment.JWT_AUDIENCE, environment.JWT_ALLOW_LEGACY_TOKENS));
  const controller = createJukeboxController(service);
  const writeLimit = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown'),
  });
  // A kiosk asks for autoplay when the queue runs dry and again near the end of each autoplay
  // track; vote skips can do that several times a minute. A limit of 1 left kiosks silent.
  const autoplayLimit = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => typeof req.body?.device_id === 'string' ? `autoplay:${req.body.device_id}` : ipKeyGenerator(req.ip ?? 'unknown'),
    // The limiter runs before the kiosk credential check and device IDs are public, so only
    // successful triggers count: unauthenticated requests cannot use up a kiosk's slot.
    skipFailedRequests: true,
  });
  router.post('/connect', controller.connect);
  router.post('/queue', writeLimit, controller.addSong);
  router.post('/vote', writeLimit, controller.vote);
  router.post('/kiosk/heartbeat', controller.kioskHeartbeat);
  router.post('/kiosk/now-playing', controller.kioskNowPlaying);
  router.post('/autoplay/trigger', autoplayLimit, controller.autoplayTrigger);
  router.get('/queue/:deviceId', controller.queue);
  router.get('/kiosk/recent/:deviceId', controller.recentPlays);
  router.post('/disconnect', controller.disconnect);
  return router;
}
