import type { NowPlayingFetcher } from '../ports/now-playing-fetcher.port.js';

const maxBytes = 256 * 1024;
const timeoutMs = 10_000;

// Metadata URLs come from operator configuration (RADIO_HISTORY_SOURCES), and Icecast status endpoints
// commonly live on private hosts and non-standard ports, so this adapter does not apply the podcast
// SSRF address policy. It bounds every request by protocol, time and response size instead.
export class HttpNowPlayingFetcher implements NowPlayingFetcher {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async fetchMetadata(input: string): Promise<unknown> {
    const url = new URL(input);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Now-playing metadata URL must use HTTP(S)');
    const headers: Record<string, string> = { Accept: 'application/json, text/plain, */*' };
    if (url.username || url.password) {
      headers.Authorization = `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString('base64')}`;
      url.username = '';
      url.password = '';
    }

    const response = await this.fetchImpl(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Now-playing metadata returned HTTP ${response.status}`);
    }
    if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error('Now-playing metadata exceeds 256 KB');
    }

    const text = await readBounded(response);
    // Mirror axios: parse JSON bodies regardless of content type, otherwise keep the text (ICY titles).
    try { return JSON.parse(text) as unknown; } catch { return text; }
  }
}

async function readBounded(response: Response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error('Now-playing metadata exceeds 256 KB');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
