import type { RequestHandler } from 'express';
import { logger } from '../../core/logging/logger.js';
import { toRadioHistoryDto } from './radio.dto.js';
import { sendLegacyError, sendLegacySuccess } from './radio-http.js';
import { channelIdSchema, emptyQuerySchema } from './radio.schema.js';
import type { RadioService } from './radio.service.js';

export function createRadioController(service: RadioService) {
  const status: RequestHandler = (req, res) => {
    if (!emptyQuerySchema.safeParse(req.query).success) return sendLegacyError(res, 'Unexpected radio status query parameters', 400, 'INVALID_QUERY');
    return sendLegacySuccess(res, service.getStatus());
  };

  const schedule: RequestHandler = async (req, res) => {
    if (!emptyQuerySchema.safeParse(req.query).success) return sendLegacyError(res, 'Unexpected radio schedule query parameters', 400, 'INVALID_QUERY');
    try {
      return sendLegacySuccess(res, await service.getSchedule());
    } catch (error) {
      logger.error({ err: error }, 'Radio schedule fetch failed');
      return sendLegacyError(res, 'Failed to fetch schedule', 500);
    }
  };

  const history: RequestHandler = async (req, res) => {
    if (!emptyQuerySchema.safeParse(req.query).success) return sendLegacyError(res, 'Unexpected radio history query parameters', 400, 'INVALID_QUERY');
    const channelId = channelIdSchema.safeParse(req.params['channelId']);
    if (!channelId.success) return sendLegacyError(res, 'Invalid radio channel ID', 400);
    try {
      const items = await service.getHistory(channelId.data);
      return sendLegacySuccess(res, items.map(toRadioHistoryDto));
    } catch (error) {
      logger.error({ err: error }, 'Radio history fetch failed');
      return sendLegacyError(res, 'Failed to fetch song history', 500);
    }
  };

  return { status, schedule, history };
}
