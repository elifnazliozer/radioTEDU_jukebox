import { randomUUID } from 'node:crypto';
import { createClient } from 'redis';
import type { LeaderLease } from '../ports/leader-lease.port.js';
import type { TaskLogger } from '../ports/task-logger.port.js';

const renewScript = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";
const releaseScript = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

export interface LeaseRedisClient {
  readonly isReady: boolean;
  readonly isOpen: boolean;
  set(key: string, value: string, options: { expiration: { type: 'PX'; value: number }; condition: 'NX' }): Promise<unknown>;
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
  quit(): Promise<unknown>;
}

// Redis lease (SET NX PX) equivalent to the legacy runWithLeaderLease. The lease is renewed while the
// task runs and then left to expire, so other instances skip the same interval instead of re-running
// it as soon as the owner finishes. While Redis is unavailable every task is skipped, as in legacy.
export class RedisLeaderLease implements LeaderLease {
  private readonly running = new Set<string>();
  private warnedUnavailable = false;

  constructor(
    private readonly client: LeaseRedisClient,
    private readonly logger: TaskLogger,
    private readonly keyPrefix = 'radiotedu:leader:',
  ) {}

  static connect(redisUrl: string, logger: TaskLogger) {
    let reportedError = false;
    const client = createClient({
      url: redisUrl,
      disableOfflineQueue: true,
      socket: { connectTimeout: 5_000, reconnectStrategy: (retries) => Math.min(500 * (retries + 1), 10_000) },
    });
    client.on('error', (error: Error) => {
      if (reportedError) return;
      reportedError = true;
      logger.warn({ err: error }, 'Leader lease Redis connection error');
    });
    client.on('ready', () => { reportedError = false; });
    void client.connect().catch((error: unknown) => logger.warn({ err: error }, 'Leader lease Redis connection failed'));
    return new RedisLeaderLease(client as unknown as LeaseRedisClient, logger);
  }

  async runExclusive(key: string, leaseMs: number, task: () => Promise<void>) {
    if (this.running.has(key)) return false;
    if (!this.client.isReady) {
      if (!this.warnedUnavailable) this.logger.warn({ key }, 'Leader lease unavailable; skipping background task');
      this.warnedUnavailable = true;
      return false;
    }
    this.warnedUnavailable = false;

    const owner = randomUUID();
    const redisKey = `${this.keyPrefix}${key}`;
    try {
      const acquired = await this.client.set(redisKey, owner, { expiration: { type: 'PX', value: leaseMs }, condition: 'NX' });
      if (acquired !== 'OK') return false;
    } catch (error) {
      this.logger.warn({ err: error, key }, 'Leader lease unavailable; skipping background task');
      return false;
    }

    this.running.add(key);
    let leaseLost = false;
    const renewTimer = setInterval(() => {
      this.client.eval(renewScript, { keys: [redisKey], arguments: [owner, String(leaseMs)] })
        .then((renewed) => { if (Number(renewed) !== 1) leaseLost = true; })
        .catch(() => { leaseLost = true; });
    }, Math.max(1_000, Math.floor(leaseMs / 3)));
    renewTimer.unref?.();

    try {
      await task();
      return !leaseLost;
    } catch (error) {
      // Let another instance retry on its next tick instead of waiting for the lease to expire.
      await this.client.eval(releaseScript, { keys: [redisKey], arguments: [owner] }).catch(() => undefined);
      throw error;
    } finally {
      clearInterval(renewTimer);
      this.running.delete(key);
    }
  }

  async close() {
    if (this.client.isOpen) await this.client.quit();
  }
}
