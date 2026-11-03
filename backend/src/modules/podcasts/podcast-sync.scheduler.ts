import type { JobQueue } from '../../core/ports/job-queue.port.js';
import { getDefaultPodcastFeeds } from './default-podcast-feeds.js';
import type { LeaderLease } from './ports/leader-lease.port.js';
import type { TaskLogger } from './ports/task-logger.port.js';
import type { PodcastFeedsService } from './podcast-feeds.service.js';

export const podcastSyncInitialDelayMs = 30_000;

export interface PodcastSyncSchedulerOptions {
  service: PodcastFeedsService;
  jobs: JobQueue;
  logger: TaskLogger;
  syncIntervalHours: number;
  defaultFeedsConfig: string | undefined;
  leaderLease?: LeaderLease;
  initialDelayMs?: number;
}

// Seeds the default feeds and queues a `podcast-feed-sync` job 30s after start and then every
// PODCAST_SYNC_INTERVAL_HOURS. Queue or database outages are logged; the timers keep running.
export function createPodcastSyncScheduler(options: PodcastSyncSchedulerOptions) {
  const intervalMs = (options.syncIntervalHours > 0 ? options.syncIntervalHours : 6) * 60 * 60 * 1000;
  // The lease spans (almost) one interval so only one instance queues a sync per interval.
  const leaseMs = Math.max(60_000, intervalMs - 60_000);
  const { service, jobs, logger, leaderLease } = options;
  const timers: NodeJS.Timeout[] = [];
  let running: Promise<void> | null = null;

  async function sync() {
    try {
      await service.seedDefaultFeeds(getDefaultPodcastFeeds(options.defaultFeedsConfig));
      const job = await jobs.enqueue('podcast-feed-sync', { requestedBy: 'system' });
      logger.info({ jobId: job.jobId }, 'Periodic podcast feed sync queued');
    } catch (error) {
      logger.error({ err: error }, 'Failed to queue periodic podcast feed sync');
    }
  }

  function runOnce() {
    if (running) return running;
    running = (async () => {
      try {
        if (leaderLease) await leaderLease.runExclusive('podcast-sync', leaseMs, sync);
        else await sync();
      } catch (error) {
        logger.error({ err: error }, 'Periodic podcast feed sync failed');
      } finally {
        running = null;
      }
    })();
    return running;
  }

  function start() {
    if (timers.length) return;
    const initial = setTimeout(() => void runOnce(), options.initialDelayMs ?? podcastSyncInitialDelayMs);
    const interval = setInterval(() => void runOnce(), intervalMs);
    initial.unref?.();
    interval.unref?.();
    timers.push(initial, interval);
  }

  async function stop() {
    while (timers.length) clearTimeout(timers.pop());
    await running;
  }

  return { start, stop, runOnce };
}
