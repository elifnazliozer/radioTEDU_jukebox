import { describe, expect, it, vi } from 'vitest';
import { ServiceUnavailableError } from '../../core/errors/app-error.js';
import type { PodcastFeedRecord, PodcastFeedsRepository } from './ports/podcast-feeds.repository.js';
import { createPodcastFeedsController } from './podcast-feeds.controller.js';
import { PodcastFeedsService } from './podcast-feeds.service.js';

const now = new Date('2026-11-02T12:00:00.000Z');
const clock = { now: () => now };
const feed = (id: string, isActive = true): PodcastFeedRecord => ({ id, title: id, feed_url: `https://${id}.example.org/rss`, is_active: isActive, last_synced_at: null, last_sync_error: null, created_by: null, created_at: now, updated_at: now });

function createRepository(feeds: PodcastFeedRecord[]) {
  return {
    listAll: vi.fn().mockResolvedValue(feeds),
    create: vi.fn(),
    findById: vi.fn(async (id: string) => feeds.find((row) => row.id === id) ?? null),
    findForSync: vi.fn(async (id: string) => feeds.find((row) => row.id === id) ?? null),
    deleteById: vi.fn(),
    upsertDefaultFeed: vi.fn().mockResolvedValue(undefined),
    saveEpisodes: vi.fn().mockResolvedValue({ processed: 2, upserted: 1, skipped: 1 }),
    markSyncSuccess: vi.fn().mockResolvedValue(undefined),
    markSyncFailure: vi.fn().mockResolvedValue(undefined),
  } satisfies PodcastFeedsRepository;
}

function createResponse() {
  const res = { statusCode: 200, body: undefined as unknown, status(code: number) { res.statusCode = code; return res; }, json(body: unknown) { res.body = JSON.parse(JSON.stringify(body)); return res; } };
  return res;
}

describe('PodcastFeedsService.runSyncJob', () => {
  it('syncs every feed (including inactive ones), reports per-feed failures and progress', async () => {
    const repository = createRepository([feed('a'), feed('b', false), feed('c')]);
    const fetcher = { fetchEpisodes: vi.fn(async (url: string) => { if (url.includes('c.')) throw new Error('HTTP 500'); return []; }) };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const progress = vi.fn().mockResolvedValue(undefined);

    const result = await new PodcastFeedsService(repository, fetcher, clock, logger).runSyncJob(undefined, progress);

    expect(result).toEqual({
      results: [
        { feed_id: 'a', status: 'synced', processed: 2, upserted: 1, skipped: 1 },
        { feed_id: 'b', status: 'synced', processed: 2, upserted: 1, skipped: 1 },
        { feed_id: 'c', status: 'failed' },
      ],
      succeeded: 2,
      failed: 1,
      total: 3,
    });
    expect(progress.mock.calls.map(([value]) => value)).toEqual([33, 67, 100]);
    expect(repository.markSyncSuccess).toHaveBeenCalledWith('a', now);
    expect(repository.markSyncFailure).toHaveBeenCalledWith('c', 'HTTP 500', now);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ feedId: 'c' }), 'Podcast feed sync job failed');
  });

  it('returns an empty result for an unknown single feed instead of failing the job', async () => {
    const service = new PodcastFeedsService(createRepository([]), { fetchEpisodes: vi.fn() }, clock);
    await expect(service.runSyncJob('missing')).resolves.toEqual({ results: [], succeeded: 0, failed: 0, total: 0 });
  });

  it('seeds unique default feeds with the clock time', async () => {
    const repository = createRepository([]);
    await new PodcastFeedsService(repository, { fetchEpisodes: vi.fn() }, clock).seedDefaultFeeds([
      { title: 'A', feedUrl: 'https://a.example.org/rss' },
      { title: 'A again', feedUrl: 'https://a.example.org/rss' },
    ]);
    expect(repository.upsertDefaultFeed).toHaveBeenCalledTimes(1);
    expect(repository.upsertDefaultFeed).toHaveBeenCalledWith({ title: 'A', feedUrl: 'https://a.example.org/rss' }, now);
  });
});

describe('podcast feed admin controller envelopes', () => {
  const user = { userId: '00000000-0000-4000-8000-000000000001', roles: ['ADMIN'] };

  it('returns 503 JOBS_UNAVAILABLE in the legacy envelope when the queue is down', async () => {
    const jobs = { enqueue: vi.fn().mockRejectedValue(new ServiceUnavailableError('Background jobs are unavailable', 'JOBS_UNAVAILABLE')) };
    const controller = createPodcastFeedsController(new PodcastFeedsService(createRepository([]), { fetchEpisodes: vi.fn() }, clock), jobs);
    const res = createResponse();
    await controller.sync({ body: {}, query: {}, user } as never, res as never, vi.fn());
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ success: false, error: 'Background jobs are unavailable', code: 'JOBS_UNAVAILABLE' });
  });

  it('still creates the feed when the initial sync cannot be queued', async () => {
    const repository = createRepository([]);
    repository.create.mockResolvedValue(feed('new'));
    const jobs = { enqueue: vi.fn().mockRejectedValue(new Error('down')) };
    const controller = createPodcastFeedsController(new PodcastFeedsService(repository, { fetchEpisodes: vi.fn() }, clock), jobs);
    const res = createResponse();
    await controller.create({ body: { title: 'New', feed_url: 'https://new.example.org/rss' }, query: {}, user } as never, res as never, vi.fn());
    expect(res.statusCode).toBe(201);
    expect(res.body).toMatchObject({ success: true, data: { feed: { id: 'new' }, sync_job_id: null }, message: 'Podcast feed created' });
  });

  it('returns 409 for duplicate feed URLs and 400 for unexpected list query parameters', async () => {
    const repository = createRepository([]);
    repository.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    const controller = createPodcastFeedsController(new PodcastFeedsService(repository, { fetchEpisodes: vi.fn() }, clock), { enqueue: vi.fn() });

    const conflict = createResponse();
    await controller.create({ body: { title: 'Dup', feed_url: 'https://dup.example.org/rss' }, query: {}, user } as never, conflict as never, vi.fn());
    expect(conflict.statusCode).toBe(409);
    expect(conflict.body).toEqual({ success: false, error: 'Podcast feed URL already exists' });

    const list = createResponse();
    await controller.list({ query: { page: '1' }, user } as never, list as never, vi.fn());
    expect(list.body).toEqual({ success: false, error: 'Unexpected podcast feed query parameters', code: 'INVALID_QUERY' });
  });
});
