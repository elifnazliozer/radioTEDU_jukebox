import { inspect } from 'node:util';
import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, it } from 'vitest';
import { REDACTED, redactAxiosErrorSecrets } from './redactAxiosError';

function buildSpotifyError() {
    const headers = new AxiosHeaders({ Authorization: 'Bearer BQB-secret-token', 'Content-Type': 'application/json' });
    const config = {
        headers,
        method: 'post',
        url: 'https://accounts.spotify.com/api/token',
        data: 'grant_type=refresh_token&refresh_token=AQD-refresh-secret&client_secret=shh',
    };
    const request = { _header: 'PUT /v1/me/player HTTP/1.1\r\nAuthorization: Bearer BQB-secret-token\r\n' };
    const response = {
        status: 404,
        statusText: 'Not Found',
        headers: {},
        config,
        request,
        data: { error: { status: 404, message: 'Device not found' } },
    };
    return new AxiosError('Request failed with status code 404', 'ERR_BAD_REQUEST', config as never, request, response as never);
}

describe('redactAxiosErrorSecrets', () => {
    it('removes bearer tokens and OAuth secrets from everything a logger would print', () => {
        const error = redactAxiosErrorSecrets(buildSpotifyError());
        const logged = inspect(error, { depth: 10 });

        expect(logged).not.toContain('BQB-secret-token');
        expect(logged).not.toContain('AQD-refresh-secret');
        expect(logged).not.toContain('client_secret=shh');
        expect(logged).toContain(REDACTED);
        expect(logged).toContain('Device not found');
    });

    it('keeps the response usable for error handling', () => {
        const error = redactAxiosErrorSecrets(buildSpotifyError());

        expect(error.response?.status).toBe(404);
        expect(error.request).toBeDefined();
        expect(error.config?.headers?.['Content-Type']).toBe('application/json');
        expect(error.config?.data).toBe(`grant_type=refresh_token&refresh_token=${REDACTED}&client_secret=${REDACTED}`);
    });

    it('leaves non-axios errors untouched', () => {
        const plain = new Error('boom');
        expect(redactAxiosErrorSecrets(plain)).toBe(plain);
    });
});
