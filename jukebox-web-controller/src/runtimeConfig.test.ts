import { describe, expect, it } from 'vitest';
import { resolveWebRuntimeConfig } from './runtimeConfig';

describe('web runtime config', () => {
  it('targets local backend and root socket path in development', () => {
    expect(
      resolveWebRuntimeConfig({
        windowOrigin: 'http://localhost:5173',
        windowProtocol: 'http:',
        windowHostname: 'localhost',
        isDev: true,
        baseUrl: '/',
      }),
    ).toEqual({
      apiRoot: 'http://localhost:3000',
      socketUrl: 'http://localhost:3000',
      socketPath: '/socket.io',
      publicBasePath: '',
    });
  });

  it('keeps API calls and sockets below the public base path in production', () => {
    // Auth cookies are scoped to /jukebox, so the API must be reached at /jukebox/api/v1.
    expect(
      resolveWebRuntimeConfig({
        windowOrigin: 'https://radiotedu.com',
        windowProtocol: 'https:',
        windowHostname: 'radiotedu.com',
        isDev: false,
        baseUrl: '/jukebox/',
      }),
    ).toEqual({
      apiRoot: 'https://radiotedu.com/jukebox',
      socketUrl: 'https://radiotedu.com',
      socketPath: '/jukebox/socket.io',
      publicBasePath: '/jukebox',
    });
  });

  it('uses an explicit API origin as given', () => {
    expect(
      resolveWebRuntimeConfig({
        windowOrigin: 'https://radiotedu.com',
        windowProtocol: 'https:',
        windowHostname: 'radiotedu.com',
        isDev: false,
        baseUrl: '/jukebox/',
        apiOriginOverride: 'http://192.168.1.20:3000',
      }).apiRoot,
    ).toBe('http://192.168.1.20:3000');
  });
});
