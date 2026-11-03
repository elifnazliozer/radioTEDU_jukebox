import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ServiceUnavailableError } from '../../core/errors/app-error.js';
import type { JobQueue } from '../../core/ports/job-queue.port.js';
import type { LeaderLease } from './ports/leader-lease.port.js';
import type { PodcastFeedsService } from './podcast-feeds.service.js';
import { createPodcastSyncScheduler } from './podcast-sync.scheduler.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const hour = 60 * 60 * 1000;

function setup(overrides: { enqueue?: ReturnType<typeof vi.fn>; leaderLease?: LeaderLease; defaultFeedsConfig?: string } = {}) {
  const service = { seedDefaultFeeds: vi.fn().mockResolvedValue(undefined) } as unknown as PodcastFeedsService & { seedDefaultFeeds: ReturnType<typeof vi.fn> };
  const enqueue = overrides.enqueue ?? vi.fn().mockResolvedValue({ jobId: '1' });
  const jobs = { enqueue } as unknown as JobQueue & { enqueue: typeof enqueue };
  const scheduler = createPodcastSyncScheduler({ service, jobs, logger, syncIntervalHours: 6, defaultFeedsConfig: overrides.defaultFeedsConfig, leaderLease: overrides.leaderLease });
  return { service, jobs, scheduler };
}

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); });

describe('podcast sync scheduler', () => {
  it('seeds default feeds and queues a sync 30s after start and then every interval', async () => {
    const { service, jobs, scheduler } = setup();
    scheduler.start();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(jobs.enqueue).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(service.seedDefaultFeeds).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ feedUrl: 'https://anchor.fm/s/1115478bc/podcast/rss' })]));
    expect(jobs.enqueue).toHaveBeenCalledWith('podcast-feed-sync', { requestedBy: 'system' });

    await vi.advanceTimersByTimeAsync(6 * hour);
    expect(jobs.enqueue).toHaveBeenCalledTimes(2);
    await scheduler.stop();
    await vi.advanceTimersByTimeAsync(12 * hour);
    expect(jobs.enqueue).toHaveBeenCalledTimes(2);
  });

  it('logs and keeps running when the job queue is unavailable', async () => {
    const enqueue = vi.fn().mockRejectedValue(new ServiceUnavailableError('Background jobs are unavailable', 'JOBS_UNAVAILABLE'));
    const { scheduler } = setup({ enqueue });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(30_000 + 6 * hour);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err: expect.any(ServiceUnavailableError) }), 'Failed to queue periodic podcast feed sync');
    await scheduler.stop();
  });

  it('skips enqueueing when DEFAULT_PODCAST_FEEDS is malformed, like legacy', async () => {
    const { jobs, scheduler } = setup({ defaultFeedsConfig: '[oops' });
    await scheduler.runOnce();
    expect(jobs.enqueue).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalled();
  });

  it('runs under the podcast-sync leader lease', async () => {
    const leaderLease: LeaderLease = { runExclusive: vi.fn().mockResolvedValue(false) };
    const { jobs, scheduler } = setup({ leaderLease });
    await scheduler.runOnce();
    expect(leaderLease.runExclusive).toHaveBeenCalledWith('podcast-sync', 6 * hour - 60_000, expect.any(Function));
    expect(jobs.enqueue).not.toHaveBeenCalled();
  });
});
