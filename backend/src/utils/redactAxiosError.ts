import axios, { type AxiosError, type AxiosInstance } from 'axios';

export const REDACTED = '[REDACTED]';

const SECRET_HEADER_NAMES = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-kiosk-credential']);
const SECRET_BODY_PARAMS = ['access_token', 'refresh_token', 'client_secret', 'code', 'code_verifier'];

function redactHeaders(headers: unknown) {
    if (!headers || typeof headers !== 'object') return;
    const record = headers as Record<string, unknown>;
    for (const key of Object.keys(record)) {
        if (SECRET_HEADER_NAMES.has(key.toLowerCase())) {
            record[key] = REDACTED;
        }
    }
}

function redactBody(data: unknown): unknown {
    if (typeof data !== 'string' || data.length === 0) return data;
    return SECRET_BODY_PARAMS.reduce(
        (body, param) => body.replace(new RegExp(`(^|[&?"\\s{,])("?${param}"?\\s*[=:]\\s*"?)[^&",}\\s]+`, 'g'), `$1$2${REDACTED}`),
        data,
    );
}

/** Hides a property from console/util.inspect output while keeping it readable in code. */
function hideFromLogs(target: object, key: string) {
    if (!(key in target)) return;
    const value = (target as Record<string, unknown>)[key];
    Object.defineProperty(target, key, { value, enumerable: false, configurable: true, writable: true });
}

/**
 * Strips bearer tokens, cookies and OAuth secrets from an axios error before it can be logged.
 * The raw Node request (whose `_header` repeats the Authorization line) is hidden from logs.
 */
export function redactAxiosErrorSecrets<T>(error: T): T {
    if (!axios.isAxiosError(error)) return error;
    const axiosError = error as AxiosError;

    for (const config of [axiosError.config, axiosError.response?.config]) {
        if (!config) continue;
        redactHeaders(config.headers);
        config.data = redactBody(config.data);
    }

    hideFromLogs(axiosError, 'request');
    if (axiosError.response) hideFromLogs(axiosError.response, 'request');

    return error;
}

const installedInstances = new WeakSet<AxiosInstance>();

export function installAxiosErrorRedaction(instance: AxiosInstance = axios) {
    // Mocked clients (tests) have no interceptor chain to hook into.
    if (!instance?.interceptors?.response || installedInstances.has(instance)) return;
    installedInstances.add(instance);
    instance.interceptors.response.use(undefined, (error: unknown) => Promise.reject(redactAxiosErrorSecrets(error)));
}
