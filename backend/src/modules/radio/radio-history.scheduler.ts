import type { LeaderLease } from './ports/leader-lease.port.js';
import type { TaskLogger } from './ports/task-logger.port.js';
import { parseRadioHistorySources } from './radio-history.parser.js';
import type { RadioHistoryService } from './radio-history.service.js';

export const radioHistoryPollIntervalMs = 30_000;
export const radioHistoryCleanupIntervalMs = 60 * 60 * 1000;

// The lease is held for (almost) one interval so ticks from other instances inside that interval are skipped.
export function leaseDurationFor(intervalMs: number) {
  return Math.max(1_000, intervalMs - Math.min(5_000, Math.floor(intervalMs / 10)));
}

export interface RadioHistorySchedulerOptions {
  service: RadioHistoryService;
  sourcesConfig: string | undefined;
  logger: TaskLogger;
  leaderLease?: LeaderLease;
  pollIntervalMs?: number;
  cleanupIntervalMs?: number;
}

// Polls RADIO_HISTORY_SOURCES for now-playing metadata (immediately, then every 30s) and prunes
// history older than 24h every hour. Failures are logged; a tick never throws.
export function createRadioHistoryScheduler(options: RadioHistorySchedulerOptions) {
  const pollIntervalMs = options.pollIntervalMs ?? radioHistoryPollIntervalMs;
  const cleanupIntervalMs = options.cleanupIntervalMs ?? radioHistoryCleanupIntervalMs;
  const { service, logger, leaderLease } = options;
  const timers: NodeJS.Timeout[] = [];
  const inFlight = new Set<Promise<void>>();
  const running = new Set<string>();

  function runTick(key: string, intervalMs: number, task: () => Promise<void>) {
    if (running.has(key)) return;
    running.add(key);
    const tick = (async () => {
      try {
        if (leaderLease) await leaderLease.runExclusive(key, leaseDurationFor(intervalMs), task);
        else await task();
      } catch (error) {
        logger.error({ err: error, task: key }, 'Radio history background task failed');
      } finally {
        running.delete(key);
      }
    })();
    inFlight.add(tick);
    void tick.finally(() => inFlight.delete(tick));
  }

  function every(intervalMs: number, callback: () => void) {
    const timer = setInterval(callback, intervalMs);
    timer.unref?.();
    timers.push(timer);
  }

  function start() {
    if (timers.length) return;
    every(cleanupIntervalMs, () => runTick('radio-history-cleanup', cleanupIntervalMs, async () => {
      const removed = await service.cleanupOldHistory();
      if (removed) logger.info({ removed }, 'Radio history cleanup completed');
    }));

    const sources = parseRadioHistorySources(options.sourcesConfig);
    if (sources === null) logger.error({}, 'RADIO_HISTORY_SOURCES is not valid JSON; radio history watcher idle');
    if (!sources?.length) {
      if (sources) logger.info({}, 'RADIO_HISTORY_SOURCES not set; radio history watcher idle (history cleanup still scheduled)');
      return;
    }

    logger.info({ sources: sources.length }, 'Watching radio sources for now-playing metadata');
    const poll = () => runTick('radio-history-poll', pollIntervalMs, async () => {
      await Promise.all(sources.map((source) => service.pollSource(source).catch((error: unknown) => {
        logger.error({ err: error, channelId: source.channelId }, 'Radio now-playing poll failed');
      })));
    });
    every(pollIntervalMs, poll);
    poll();
  }

  async function stop() {
    while (timers.length) clearInterval(timers.pop());
    await Promise.allSettled([...inFlight]);
  }

  return { start, stop };
}
