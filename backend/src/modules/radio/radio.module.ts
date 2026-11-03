import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { Environment } from '../../core/config/env.js';
import { systemClock } from '../../core/infra/system-clock.js';
import { logger } from '../../core/logging/logger.js';
import type { Clock } from '../../core/ports/clock.port.js';
import { HttpNowPlayingFetcher } from './infra/http-now-playing-fetcher.js';
import { PrismaRadioRepository } from './infra/prisma-radio.repository.js';
import { PrismaRadioProfilesRepository } from './infra/prisma-radio-profiles.repository.js';
import type { LeaderLease } from './ports/leader-lease.port.js';
import type { NowPlayingFetcher } from './ports/now-playing-fetcher.port.js';
import { createRadioHistoryScheduler } from './radio-history.scheduler.js';
import { RadioHistoryService } from './radio-history.service.js';
import { createRadioProfilesRouter } from './radio-profiles.router.js';
import { RadioProfilesService } from './radio-profiles.service.js';
import { createRadioRouter } from './radio.router.js';
import { RadioService } from './radio.service.js';

export interface RadioModuleOptions {
  // Shared cluster lease; without one the background tasks run in-process on every instance.
  leaderLease?: LeaderLease;
  clock?: Clock;
  nowPlayingFetcher?: NowPlayingFetcher;
}

export function createRadioModule(client: PrismaClient, environment: Pick<Environment, 'RADIO_STREAM_URL' | 'RADIO_HISTORY_SOURCES'>, options: RadioModuleOptions = {}) {
  const clock = options.clock ?? systemClock;
  const repository = new PrismaRadioRepository(client);
  const service = new RadioService(repository, environment.RADIO_STREAM_URL ?? 'https://stream.radiotedu.com/live', clock);
  const historyService = new RadioHistoryService(repository, options.nowPlayingFetcher ?? new HttpNowPlayingFetcher(), clock);
  const radioProfilesService = new RadioProfilesService(new PrismaRadioProfilesRepository(client), clock);
  const historyScheduler = createRadioHistoryScheduler({
    service: historyService,
    sourcesConfig: environment.RADIO_HISTORY_SOURCES,
    logger,
    leaderLease: options.leaderLease,
  });
  return {
    router: createRadioRouter(service),
    service,
    historyService,
    radioProfilesRouter: createRadioProfilesRouter(radioProfilesService),
    radioProfilesService,
    startBackgroundTasks: () => historyScheduler.start(),
    stop: () => historyScheduler.stop(),
  };
}
