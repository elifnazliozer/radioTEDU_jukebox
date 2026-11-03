import pino, { type LoggerOptions } from 'pino';
import { pinoHttp } from 'pino-http';

export function createLogger(options: LoggerOptions = {}) {
  return pino({ redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers.x-kiosk-credential'], ...options });
}

export const logger = createLogger();

// Request logs carry method, path (no query string) and status only, like the legacy backend.
// pino-http's default serializers log `res.getHeaders()` (Set-Cookie with access and refresh
// tokens) and the full URL (OAuth `code` and `state` on Spotify callbacks).
export const requestLogger = pinoHttp({
  logger,
  serializers: {
    req: (req: { id?: unknown; method?: string; url?: string }) => ({
      id: req.id,
      method: req.method,
      path: (req.url ?? '').split('?')[0],
    }),
    res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
  },
});
