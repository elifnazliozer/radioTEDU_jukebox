export interface WebRuntimeConfigInput {
  windowOrigin: string;
  windowProtocol: string;
  windowHostname: string;
  isDev: boolean;
  baseUrl: string;
  apiOriginOverride?: string;
}

export interface WebRuntimeConfig {
  apiRoot: string;
  socketUrl: string;
  socketPath: string;
  publicBasePath: string;
}

export function normalizePublicBasePath(baseUrl?: string) {
  if (!baseUrl || baseUrl === '/') {
    return '';
  }

  const withLeadingSlash = baseUrl.startsWith('/') ? baseUrl : `/${baseUrl}`;
  return withLeadingSlash.endsWith('/')
    ? withLeadingSlash.slice(0, -1)
    : withLeadingSlash;
}

export function resolveWebRuntimeConfig(input: WebRuntimeConfigInput): WebRuntimeConfig {
  const publicBasePath = normalizePublicBasePath(input.baseUrl);
  const override = input.apiOriginOverride?.trim();
  const apiOrigin = override
    || (input.isDev
      ? `${input.windowProtocol}//${input.windowHostname}:3000`
      : input.windowOrigin);
  // In production the API is called below the public base path (/jukebox/api/v1, which the proxy
  // forwards to the backend's /api/v1): the auth cookies are scoped to that path, so a call to the
  // bare /api/v1 would go out without them.
  const apiRoot = override || input.isDev ? apiOrigin : `${apiOrigin}${publicBasePath}`;

  return {
    apiRoot,
    socketUrl: apiOrigin,
    socketPath: `${publicBasePath || ''}/socket.io`,
    publicBasePath,
  };
}
