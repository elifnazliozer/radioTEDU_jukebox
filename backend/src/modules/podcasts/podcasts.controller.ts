import type { RequestHandler } from 'express';
import { logger } from '../../core/logging/logger.js';
import { normalizePodcastListQuery, podcastListQuerySchema } from './podcasts.schema.js';
import { sendLegacyError, sendLegacySuccess } from './podcasts-http.js';
import type { PodcastsService } from './podcasts.service.js';

export function createPodcastsController(service: PodcastsService) {
  const list: RequestHandler = async (req, res) => {
    const parsed = podcastListQuerySchema.safeParse(req.query);
    if (!parsed.success) return sendLegacyError(res, 'Invalid podcast pagination query', 400, 'INVALID_PODCAST_QUERY');
    const { page, perPage } = normalizePodcastListQuery(parsed.data);
    try {
      return sendLegacySuccess(res, await service.listEpisodes(page, perPage));
    } catch (error) {
      logger.error({ err: error }, 'Podcast list failed');
      return sendLegacyError(res, 'Failed to fetch podcasts', 500);
    }
  };
  return { list };
}
