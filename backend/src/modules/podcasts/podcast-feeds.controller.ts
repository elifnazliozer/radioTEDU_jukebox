import type { RequestHandler } from 'express';
import { AppError } from '../../core/errors/app-error.js';
import { logger } from '../../core/logging/logger.js';
import { createFeedSchema, emptyRequestSchema, feedIdSchema, syncFeedSchema } from './podcast-feeds.schema.js';
import type { PodcastFeedsService } from './podcast-feeds.service.js';
import type { JobQueue } from '../../core/ports/job-queue.port.js';
import { sendLegacyError, sendLegacySuccess } from './podcasts-http.js';
import { randomUUID } from 'node:crypto';

const isAppError = (error: unknown, statusCode: number): error is AppError => error instanceof AppError && error.statusCode === statusCode;

export function createPodcastFeedsController(service: PodcastFeedsService, jobs: JobQueue) {
  const list: RequestHandler = async (req, res) => {
    if (!emptyRequestSchema.safeParse(req.query).success) return sendLegacyError(res, 'Unexpected podcast feed query parameters', 400, 'INVALID_QUERY');
    try { return sendLegacySuccess(res, { feeds: await service.list() }, 'Podcast feeds fetched'); }
    catch (error) { logger.error({ err: error }, 'List podcast feeds failed'); return sendLegacyError(res, 'Failed to fetch podcast feeds', 500); }
  };

  const create: RequestHandler = async (req, res) => {
    const body = createFeedSchema.safeParse(req.body);
    if (!body.success) return sendLegacyError(res, 'Invalid podcast feed payload', 400, 'INVALID_PODCAST_FEED');
    try {
      const feed = await service.create({ title: body.data.title, feedUrl: body.data.feed_url, userId: req.user?.userId ?? null });
      let syncJobId: string | null = null;
      try { syncJobId = (await jobs.enqueue('podcast-feed-sync', { requestedBy: req.user?.userId ?? 'system', feedId: feed.id }, { jobId: `podcast-feed-${randomUUID()}` })).jobId; }
      catch (error) { logger.warn({ err: error, feedId: feed.id }, 'Initial podcast feed sync could not be queued'); }
      return sendLegacySuccess(res, { feed, sync_job_id: syncJobId }, 'Podcast feed created', 201);
    } catch (error) {
      if (isAppError(error, 409)) return sendLegacyError(res, 'Podcast feed URL already exists', 409);
      if (isAppError(error, 400)) return sendLegacyError(res, error.message, 400);
      logger.error({ err: error }, 'Create podcast feed failed');
      return sendLegacyError(res, 'Failed to create podcast feed', 500);
    }
  };

  const sync: RequestHandler = async (req, res) => {
    const body = syncFeedSchema.safeParse(req.body ?? {});
    if (!body.success) return sendLegacyError(res, 'Invalid podcast sync request', 400, 'INVALID_PODCAST_SYNC_REQUEST');
    try {
      const feedId = body.data.feed_id;
      if (feedId) await service.assertExists(feedId);
      const job = await jobs.enqueue('podcast-feed-sync', { requestedBy: req.user?.userId ?? 'system', ...(feedId ? { feedId } : {}) }, { jobId: `podcast-feed-${randomUUID()}` });
      return sendLegacySuccess(res, { job_id: job.jobId, state: 'queued' }, 'Podcast feed sync queued', 202);
    } catch (error) {
      if (isAppError(error, 404)) return sendLegacyError(res, 'Podcast feed not found', 404);
      if (isAppError(error, 503)) return sendLegacyError(res, error.message, 503, 'JOBS_UNAVAILABLE');
      logger.error({ err: error }, 'Sync podcast feeds failed');
      return sendLegacyError(res, 'Failed to sync podcast feeds', 500);
    }
  };

  const remove: RequestHandler = async (req, res) => {
    const params = feedIdSchema.safeParse(req.params);
    if (!params.success || !emptyRequestSchema.safeParse(req.body ?? {}).success || !emptyRequestSchema.safeParse(req.query).success) return sendLegacyError(res, 'Invalid podcast feed ID', 400, 'INVALID_PODCAST_FEED_ID');
    try { await service.delete(params.data.id); return sendLegacySuccess(res, { feed: { id: params.data.id } }, 'Podcast feed deleted'); }
    catch (error) {
      if (isAppError(error, 404)) return sendLegacyError(res, 'Podcast feed not found', 404);
      logger.error({ err: error }, 'Delete podcast feed failed');
      return sendLegacyError(res, 'Failed to delete podcast feed', 500);
    }
  };

  return { list, create, sync, remove };
}
