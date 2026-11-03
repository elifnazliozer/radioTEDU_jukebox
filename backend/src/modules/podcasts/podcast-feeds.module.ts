import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { Environment } from '../../core/config/env.js';
import { systemClock } from '../../core/infra/system-clock.js';
import { logger } from '../../core/logging/logger.js';
import type { Clock } from '../../core/ports/clock.port.js';
import type { JobQueue } from '../../core/ports/job-queue.port.js';
import { PrismaPodcastFeedsRepository } from './infra/prisma-podcast-feeds.repository.js';
import { SsrfSafeFeedFetcher } from './infra/ssrf-safe-feed-fetcher.js';
import type { LeaderLease } from './ports/leader-lease.port.js';
import { PodcastFeedsService } from './podcast-feeds.service.js';
import { createPodcastFeedsRouter } from './podcast-feeds.router.js';
import { createPodcastSyncScheduler } from './podcast-sync.scheduler.js';

export interface PodcastFeedsModuleOptions {
  environment?: Pick<Environment, 'PODCAST_SYNC_INTERVAL_HOURS' | 'DEFAULT_PODCAST_FEEDS'>;
  // Shared cluster lease; without one the periodic sync runs in-process on every instance.
  leaderLease?: LeaderLease;
  clock?: Clock;
}

export function createPodcastFeedsModule(client: PrismaClient, options: PodcastFeedsModuleOptions = {}) {
  const repository = new PrismaPodcastFeedsRepository(client);
  const service = new PodcastFeedsService(repository, new SsrfSafeFeedFetcher(), options.clock ?? systemClock, logger);
  let scheduler: ReturnType<typeof createPodcastSyncScheduler> | null = null;
  return {
    service,
    createAdminRouter: (jobs: JobQueue) => createPodcastFeedsRouter(service, jobs),
    startBackgroundTasks: (jobs: JobQueue) => {
      scheduler ??= createPodcastSyncScheduler({
        service,
        jobs,
        logger,
        syncIntervalHours: options.environment?.PODCAST_SYNC_INTERVAL_HOURS ?? 6,
        defaultFeedsConfig: options.environment?.DEFAULT_PODCAST_FEEDS,
        leaderLease: options.leaderLease,
      });
      scheduler.start();
    },
    stop: async () => { await scheduler?.stop(); },
  };
}
