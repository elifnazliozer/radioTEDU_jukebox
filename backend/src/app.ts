import express, { type Router } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { requestId } from './core/http/request-id.middleware.js';
import { requestLogger } from './core/logging/logger.js';
import type { Environment } from './core/config/env.js';
import { AppError, NotFoundError } from './core/errors/app-error.js';
import { errorHandler } from './core/http/error-handler.js';

export function createApp(apiRouter: Router, environment: Environment, readinessCheck: () => Promise<void>) {
  const app = express();
  app.set('trust proxy', environment.TRUST_PROXY_HOPS);
  const basePath = environment.PUBLIC_BASE_PATH;
  // Legacy parity: public routes are reachable both at the root and below PUBLIC_BASE_PATH.
  const withBase = (route: string) => (basePath ? [route, `${basePath}${route}`] : [route]);

  app.use(requestId);
  app.use(requestLogger);

  // Static client apps keep the legacy relaxed headers (the kiosk loads the Spotify SDK
  // and the controller is a built SPA); the strict helmet policy below covers the API.
  const staticHeaders = helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } });
  const sendNoContent = (_req: express.Request, res: express.Response) => { res.status(204).end(); };
  app.get('/favicon.ico', sendNoContent);
  app.get('/.well-known/appspecific/com.chrome.devtools.json', sendNoContent);
  app.use(withBase('/kiosk'), staticHeaders, express.static(path.resolve(environment.KIOSK_STATIC_DIRECTORY), {
    dotfiles: 'deny',
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    },
  }));
  const controllerDistPath = path.resolve(environment.CONTROLLER_DIST_DIRECTORY);
  const controllerIndexPath = path.join(controllerDistPath, 'index.html');
  app.use(withBase('/controller'), staticHeaders, express.static(controllerDistPath, { dotfiles: 'deny' }));
  app.get(withBase('/controller/*splat'), staticHeaders, (_req, res, next) => {
    if (!existsSync(controllerIndexPath)) return next();
    return res.sendFile(controllerIndexPath);
  });
  // Legacy API alias kept for kiosk clients that still call /jukebox/kiosk/* for API requests.
  app.use('/jukebox/kiosk', (req, res) => res.redirect(308, `/api/v1/jukebox/kiosk${req.url}`));

  app.use(helmet());
  app.use(cors({
    origin: environment.CORS_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-auth-transport', 'x-guest-fingerprint', 'x-kiosk-credential'],
  }));
  app.use(express.json({ limit: '1mb' }));
  // Per client IP, so it must leave room for many phones behind one campus NAT: each open
  // controller and kiosk polls the queue every few seconds. Same ceiling as the legacy backend;
  // the abuse-prone routes (sign-in, writes, autoplay) keep their own tighter limits.
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: 500,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) => {
        next(new AppError('Too many requests', 429, 'RATE_LIMITED'));
      },
    }),
  );

  const live = (_req: express.Request, res: express.Response) => res.status(200).json({ status: 'ok' });
  app.get(withBase('/health'), live);
  app.get(withBase('/health/live'), live);
  app.get(withBase('/health/ready'), async (req, res) => {
    const configured = environment.HEALTHCHECK_TOKEN;
    const supplied = /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1] ?? '';
    if (!configured || !supplied) return res.sendStatus(404);
    const expectedBytes = Buffer.from(configured);
    const suppliedBytes = Buffer.from(supplied);
    if (expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) {
      return res.sendStatus(404);
    }
    try {
      await readinessCheck();
      return res.status(200).json({ status: 'ready' });
    } catch {
      return res.status(503).json({ status: 'not_ready' });
    }
  });

  app.use(withBase('/uploads'), express.static(environment.UPLOAD_DIRECTORY, {
    dotfiles: 'deny',
    index: false,
    fallthrough: true,
    maxAge: '1d',
    immutable: true,
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    },
  }));

  app.use('/api/v1', apiRouter);
  app.use((_req, _res, next) => next(new NotFoundError('Route not found')));
  app.use(errorHandler);

  return app;
}
