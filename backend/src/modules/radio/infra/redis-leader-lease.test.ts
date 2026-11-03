import { describe, expect, it, vi } from 'vitest';
import { RedisLeaderLease, type LeaseRedisClient } from './redis-leader-lease.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function createClient(overrides: Partial<LeaseRedisClient> = {}) {
  return {
    isReady: true,
    isOpen: true,
    set: vi.fn().mockResolvedValue('OK'),
    eval: vi.fn().mockResolvedValue(1),
    quit: vi.fn().mockResolvedValue('OK'),
    ...overrides,
  } as LeaseRedisClient & { set: ReturnType<typeof vi.fn>; eval: ReturnType<typeof vi.fn> };
}

describe('RedisLeaderLease', () => {
  it('runs the task when SET NX PX acquires the lease and leaves the key to expire', async () => {
    const client = createClient();
    const task = vi.fn().mockResolvedValue(undefined);

    await expect(new RedisLeaderLease(client, logger).runExclusive('podcast-sync', 60_000, task)).resolves.toBe(true);
    expect(client.set).toHaveBeenCalledWith('radiotedu:leader:podcast-sync', expect.any(String), { expiration: { type: 'PX', value: 60_000 }, condition: 'NX' });
    expect(task).toHaveBeenCalledOnce();
    expect(client.eval).not.toHaveBeenCalled();
  });

  it('skips the task when another instance holds the lease', async () => {
    const client = createClient({ set: vi.fn().mockResolvedValue(null) });
    const task = vi.fn();

    await expect(new RedisLeaderLease(client, logger).runExclusive('radio-history-poll', 27_000, task)).resolves.toBe(false);
    expect(task).not.toHaveBeenCalled();
  });

  it('skips the task and warns while Redis is unavailable', async () => {
    const task = vi.fn();
    await expect(new RedisLeaderLease(createClient({ isReady: false }), logger).runExclusive('k', 1_000, task)).resolves.toBe(false);
    await expect(new RedisLeaderLease(createClient({ set: vi.fn().mockRejectedValue(new Error('down')) }), logger).runExclusive('k', 1_000, task)).resolves.toBe(false);
    expect(task).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('releases the lease when the task fails so another instance can retry', async () => {
    const client = createClient();
    await expect(new RedisLeaderLease(client, logger).runExclusive('k', 1_000, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(client.eval).toHaveBeenCalledWith(expect.stringContaining("redis.call('del'"), { keys: ['radiotedu:leader:k'], arguments: [expect.any(String)] });
  });

  it('renews the lease while a long task runs', async () => {
    vi.useFakeTimers();
    try {
      const client = createClient();
      let finish: () => void = () => undefined;
      const run = new RedisLeaderLease(client, logger).runExclusive('k', 3_000, () => new Promise<void>((resolve) => { finish = resolve; }));
      await vi.advanceTimersByTimeAsync(2_500);
      expect(client.eval).toHaveBeenCalledWith(expect.stringContaining('pexpire'), { keys: ['radiotedu:leader:k'], arguments: [expect.any(String), '3000'] });
      finish();
      await expect(run).resolves.toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
