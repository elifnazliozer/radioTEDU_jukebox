import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeaderLease } from './ports/leader-lease.port.js';
import { createRadioHistoryScheduler, leaseDurationFor } from './radio-history.scheduler.js';
import type { RadioHistoryService } from './radio-history.service.js';

const sources = JSON.stringify([{ channelId: 'main', metadataUrl: 'http://icecast:8000/status-json.xsl' }, { channelId: 'second', metadataUrl: 'https://radio.example.org/now.json' }]);
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function createService() {
  return {
    pollSource: vi.fn().mockResolvedValue(true),
    cleanupOldHistory: vi.fn().mockResolvedValue(0),
  } as unknown as RadioHistoryService & { pollSource: ReturnType<typeof vi.fn>; cleanupOldHistory: ReturnType<typeof vi.fn> };
}

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); });

describe('radio history scheduler', () => {
  it('polls every source immediately and then every 30 seconds', async () => {
    const service = createService();
    const scheduler = createRadioHistoryScheduler({ service, sourcesConfig: sources, logger });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(service.pollSource).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(service.pollSource).toHaveBeenCalledTimes(4);
    await scheduler.stop();

    await vi.advanceTimersByTimeAsync(120_000);
    expect(service.pollSource).toHaveBeenCalledTimes(4);
  });

  it('cleans up hourly even when no sources are configured', async () => {
    const service = createService();
    const scheduler = createRadioHistoryScheduler({ service, sourcesConfig: undefined, logger });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(service.cleanupOldHistory).toHaveBeenCalledTimes(1);
    expect(service.pollSource).not.toHaveBeenCalled();
    await scheduler.stop();
  });

  it('logs failed polls and invalid configuration without throwing', async () => {
    const service = createService();
    service.pollSource.mockRejectedValueOnce(new Error('timeout'));
    const scheduler = createRadioHistoryScheduler({ service, sourcesConfig: sources, logger });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ channelId: 'main' }), 'Radio now-playing poll failed');
    await scheduler.stop();

    const invalid = createRadioHistoryScheduler({ service, sourcesConfig: '[oops', logger });
    invalid.start();
    expect(logger.error).toHaveBeenCalledWith({}, expect.stringContaining('not valid JSON'));
    await invalid.stop();
  });

  it('runs ticks through the leader lease and skips work when the lease is held elsewhere', async () => {
    const service = createService();
    const leaderLease: LeaderLease = { runExclusive: vi.fn().mockResolvedValue(false) };
    const scheduler = createRadioHistoryScheduler({ service, sourcesConfig: sources, logger, leaderLease });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(leaderLease.runExclusive).toHaveBeenCalledWith('radio-history-poll', leaseDurationFor(30_000), expect.any(Function));
    expect(service.pollSource).not.toHaveBeenCalled();
    await scheduler.stop();
  });

  it('does not start an overlapping poll while the previous one is still running', async () => {
    const service = createService();
    let release: () => void = () => undefined;
    service.pollSource.mockImplementation(() => new Promise((resolve) => { release = () => resolve(true); }));
    const scheduler = createRadioHistoryScheduler({ service, sourcesConfig: JSON.stringify([{ channelId: 'main', metadataUrl: 'http://x' }]), logger });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(service.pollSource).toHaveBeenCalledTimes(1);
    release();
    await scheduler.stop();
  });
});
