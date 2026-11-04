import { Queue, Worker, createNodeRedisClient, type JobsOptions } from 'bullmq';
import { createClient } from 'redis';
import type { JobQueue } from '../../../core/ports/job-queue.port.js';
import { ServiceUnavailableError } from '../../../core/errors/app-error.js';
import { logger } from '../../../core/logging/logger.js';

export interface JobPayload { requestedBy: string; feedId?: string; songId?: string }
export type JobProcessor = (name: string, payload: JobPayload, updateProgress: (value: number) => Promise<void>) => Promise<unknown>;

const queueName = 'radiotedu-background-jobs';

function isRedisVersionSupported(version: string | undefined) {
  const major = Number(/^(\d+)\./.exec(version ?? '')?.[1]);
  return major >= 5;
}

// BullMQ is driven through node-redis (the `redis` dependency) because the optional ioredis
// package is not installed. Startup never blocks on Redis: the HTTP server comes up and job
// endpoints answer 503 until the queue and worker are ready.
export class BullMqJobQueue implements JobQueue {
  private queue: Queue<JobPayload> | undefined;
  private worker: Worker<JobPayload> | undefined;
  private readonly redisClient: ReturnType<typeof createClient>;

  constructor(redisUrl: string, processor: JobProcessor) {
    this.redisClient = createClient({
      url: redisUrl,
      socket: {
        connectTimeout: 5_000,
        // Keep retrying (capped backoff) so a Redis/Memurai restart does not leave jobs down until
        // the backend itself is restarted.
        reconnectStrategy: (retries) => Math.min(500 * (retries + 1), 10_000),
      },
    });
    this.redisClient.on('error', (error: Error) => logger.error({ err: error }, 'BullMQ Redis connection error'));
    void this.start(processor).catch(async (error: unknown) => {
      logger.error({ err: error }, 'Background jobs are disabled');
      await this.close().catch(() => undefined);
    });
  }

  private async start(processor: JobProcessor) {
    await this.redisClient.connect();
    const serverInfo = await this.redisClient.info('server');
    const redisVersion = /^redis_version:([^\r\n]+)/m.exec(serverInfo)?.[1];
    if (!isRedisVersionSupported(redisVersion)) throw new Error(`Unsupported Redis version for BullMQ: ${redisVersion ?? 'unknown'}`);

    const connection = createNodeRedisClient(this.redisClient);
    this.queue = new Queue<JobPayload>(queueName, {
      connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1_000 },
        removeOnComplete: { age: 24 * 60 * 60, count: 2_000 },
        removeOnFail: { age: 7 * 24 * 60 * 60, count: 5_000 },
      },
    });
    this.worker = new Worker<JobPayload>(queueName, (job) => processor(job.name, job.data, (progress) => job.updateProgress(progress)), { connection, concurrency: 2 });
    this.queue.on('error', (error) => logger.error({ err: error }, 'BullMQ queue connection error'));
    this.worker.on('error', (error) => logger.error({ err: error }, 'BullMQ worker connection error'));
    await this.worker.waitUntilReady();
    logger.info('Background jobs ready');
  }

  private requireQueue() {
    if (!this.queue) throw new ServiceUnavailableError('Background jobs are unavailable', 'JOBS_UNAVAILABLE');
    return this.queue;
  }

  async enqueue<TPayload>(name: string, payload: TPayload, options?: { jobId?: string }) {
    const queue = this.requireQueue();
    try {
      const job = await queue.add(name, payload as JobPayload, { ...(options?.jobId ? { jobId: options.jobId } : {}) } satisfies JobsOptions);
      return { jobId: String(job.id) };
    } catch (error) { throw new ServiceUnavailableError('Background jobs are unavailable', 'JOBS_UNAVAILABLE', { cause: error }); }
  }

  async getJobStatus(jobId: string) {
    const queue = this.requireQueue();
    let job;
    try { job = await queue.getJob(jobId); }
    catch (error) { throw new ServiceUnavailableError('Background jobs are unavailable', 'JOBS_UNAVAILABLE', { cause: error }); }
    if (!job) return null;
    return {
      ownerId: job.data.requestedBy,
      id: String(job.id),
      name: job.name,
      state: await job.getState(),
      progress: job.progress,
      result: job.returnvalue ?? null,
      failed: Boolean(job.failedReason),
      finishedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
    };
  }

  async readinessCheck() {
    // Not awaiting startup: with Redis down it keeps reconnecting and would never settle.
    const queue = this.requireQueue();
    if (!this.worker) throw new ServiceUnavailableError('Background jobs are unavailable', 'JOBS_UNAVAILABLE');
    await queue.getJobCounts('waiting', 'active', 'failed');
    await this.worker.waitUntilReady();
  }

  async close() {
    await this.worker?.close();
    await this.queue?.close();
    this.worker = undefined;
    this.queue = undefined;
    // A client still reconnecting cannot quit gracefully; drop it instead.
    if (this.redisClient.isReady) await this.redisClient.quit();
    else if (this.redisClient.isOpen) this.redisClient.destroy();
  }
}
