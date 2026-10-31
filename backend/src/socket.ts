import { Server } from 'socket.io';
import { db } from './db';
import { verifyAccessToken } from './middleware/auth';
import { CorsOrigin, resolveCorsOrigins } from './config/cors';
import { kioskSecretMatches } from './services/kioskCredentials';

let io: Server;

function normalizeSocketPath(publicBasePath?: string) {
    const trimmed = (publicBasePath || '').trim();
    if (!trimmed || trimmed === '/') {
        return '/socket.io';
    }

    const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    const normalizedBasePath = withLeadingSlash.endsWith('/')
        ? withLeadingSlash.slice(0, -1)
        : withLeadingSlash;

    return `${normalizedBasePath}/socket.io`;
}

const IS_TEST_ENV = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

/**
 * Picks the user token a socket handshake should authenticate with, or '' for the kiosk path.
 * A kiosk served from the backend origin shares localhost cookies with the controller,
 * so explicit kiosk credentials must win over an ambient `rtj_access` cookie.
 */
export function selectSocketUserAccessToken(auth: Record<string, unknown>, cookieHeader?: string): string {
    if (typeof auth.token === 'string' && auth.token) return auth.token;

    const hasKioskCredentials = typeof auth.deviceId === 'string' && auth.deviceId !== ''
        && typeof auth.devicePassword === 'string' && auth.devicePassword !== '';
    if (hasKioskCredentials) return '';

    return cookieHeader
        ?.split(';')
        .map((entry) => entry.trim())
        .find((entry) => entry.startsWith('rtj_access='))
        ?.slice('rtj_access='.length) ?? '';
}

export const initIO = (server: any, options: { corsOrigin?: CorsOrigin } = {}) => {
    const corsOrigin = options.corsOrigin ?? resolveCorsOrigins(process.env.CORS_ORIGINS, {
        isProduction: process.env.NODE_ENV === 'production' && !IS_TEST_ENV,
    });

    io = new Server(server, {
        cors: { origin: corsOrigin === '*' ? true : corsOrigin, credentials: true },
        path: normalizeSocketPath(process.env.PUBLIC_BASE_PATH),
    });

    io.use(async (socket, next) => {
        const auth = socket.handshake.auth ?? {};
        const accessToken = selectSocketUserAccessToken(auth, socket.handshake.headers.cookie);
        if (accessToken) {
            try {
                const user = verifyAccessToken(accessToken) as {
                    id?: string;
                    role?: string;
                    exp?: number;
                };
                if (user.id && ['user', 'guest', 'moderator', 'admin'].includes(user.role ?? '')) {
                    socket.data.role = user.role;
                    socket.data.userId = user.id;
                    socket.data.tokenExpiresAt = user.exp;
                    return next();
                }
            } catch {
                // Invalid user tokens do not grant access; the kiosk credential path is checked below.
            }
        }

        const deviceId = typeof auth.deviceId === 'string' ? auth.deviceId : '';
        const devicePassword = typeof auth.devicePassword === 'string' ? auth.devicePassword : '';
        if (!deviceId || !devicePassword) return next(new Error('Unauthorized'));

        try {
            const result = await db.query(
                `SELECT d.id, d.is_active, kc.credential_hash, kc.expires_at
                 FROM devices d
                 JOIN kiosk_credentials kc ON kc.device_id = d.id
                 WHERE d.id = $1 AND kc.revoked_at IS NULL AND kc.expires_at > NOW()`,
                [deviceId],
            );
            const device = result.rows[0];
            if (!device || !device.is_active) {
                return next(new Error('Unauthorized'));
            }

            if (!kioskSecretMatches(device.credential_hash, devicePassword)) {
                return next(new Error('Unauthorized'));
            }

            socket.data.role = 'kiosk';
            socket.data.deviceId = device.id;
            socket.data.credentialExpiresAt = Math.floor(new Date(device.expires_at).getTime() / 1000);
            return next();
        } catch {
            return next(new Error('Unauthorized'));
        }
    });
    return io;
};

export const getIO = () => {
    if (!io) {
        // No-op or throw error. For our routes, we'll handle the optionality.
    }
    return io;
};
