import { describe, expect, it, vi } from 'vitest';
import { HttpNowPlayingFetcher } from './http-now-playing-fetcher.js';

const respond = (body: string, init: ResponseInit = {}) => vi.fn().mockResolvedValue(new Response(body, init)) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe('HttpNowPlayingFetcher', () => {
  it('parses JSON bodies regardless of content type and returns other bodies as text', async () => {
    await expect(new HttpNowPlayingFetcher(respond('{"title":"Song"}', { headers: { 'content-type': 'text/plain' } })).fetchMetadata('http://icecast:8000/status-json.xsl'))
      .resolves.toEqual({ title: 'Song' });
    await expect(new HttpNowPlayingFetcher(respond('Artist - Title')).fetchMetadata('https://radio.example.org/now')).resolves.toBe('Artist - Title');
  });

  it('applies a timeout signal and moves URL credentials into a Basic header', async () => {
    const fetchImpl = respond('{}');
    await new HttpNowPlayingFetcher(fetchImpl).fetchMetadata('http://user:p%40ss@icecast:8000/status-json.xsl');
    const [url, init] = fetchImpl.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe('http://icecast:8000/status-json.xsl');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('user:p@ss').toString('base64')}`);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('rejects non-HTTP URLs, error statuses and oversized bodies', async () => {
    await expect(new HttpNowPlayingFetcher(respond('{}')).fetchMetadata('file:///etc/passwd')).rejects.toThrow(/HTTP\(S\)/);
    await expect(new HttpNowPlayingFetcher(respond('nope', { status: 503 })).fetchMetadata('http://x/')).rejects.toThrow(/HTTP 503/);
    await expect(new HttpNowPlayingFetcher(respond('x'.repeat(300 * 1024))).fetchMetadata('http://x/')).rejects.toThrow(/exceeds 256 KB/);
  });
});
