import type { RequestHandler, Response } from 'express';
import type { z } from 'zod';
import { UnauthorizedError, ValidationError } from '../../core/errors/app-error.js';
import { normalizeHistoryLimit, type LibraryService } from './library.service.js';
import {
  contentKindSchema,
  favoriteBodySchema,
  historyBodySchema,
  identifierSchema,
  progressBodySchema,
} from './library.schema.js';

// Same envelope as the legacy `sendSuccess` helper; an omitted message is left out of the JSON.
const sendSuccess = (res: Response, data: unknown, message?: string, status = 200) =>
  res.status(status).json({ success: true, data, message });

// Legacy reported the first Zod issue message as a 400.
function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new ValidationError(result.error.issues[0]?.message ?? 'Invalid request');
  return result.data;
}

export function createLibraryController(service: LibraryService) {
  const library: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    try { return sendSuccess(res, await service.getLibrary(req.user.userId)); }
    catch (error) { return next(error); }
  };

  const saveFavorite: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    try {
      const kind = parse(contentKindSchema, req.params.kind);
      const contentId = parse(identifierSchema, req.params.contentId);
      const body = parse(favoriteBodySchema, req.body ?? {});
      return sendSuccess(res, await service.saveFavorite(req.user.userId, kind, contentId, body), 'Favorite saved');
    } catch (error) { return next(error); }
  };

  const removeFavorite: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    try {
      const kind = parse(contentKindSchema, req.params.kind);
      const contentId = parse(identifierSchema, req.params.contentId);
      return sendSuccess(res, await service.removeFavorite(req.user.userId, kind, contentId), 'Favorite removed');
    } catch (error) { return next(error); }
  };

  const saveProgress: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    try {
      const episodeId = parse(identifierSchema, req.params.episodeId);
      const body = parse(progressBodySchema, req.body);
      return sendSuccess(res, await service.saveProgress(req.user.userId, episodeId, body), 'Listening progress saved');
    } catch (error) { return next(error); }
  };

  const history: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    try { return sendSuccess(res, await service.listHistory(req.user.userId, normalizeHistoryLimit(req.query.limit))); }
    catch (error) { return next(error); }
  };

  const recordHistory: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    try {
      const body = parse(historyBodySchema, req.body);
      return sendSuccess(res, await service.recordHistory(req.user.userId, body), 'Listening event recorded', 201);
    } catch (error) { return next(error); }
  };

  const clearHistory: RequestHandler = async (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    try { return sendSuccess(res, await service.clearHistory(req.user.userId), 'Listening history cleared'); }
    catch (error) { return next(error); }
  };

  return { library, saveFavorite, removeFavorite, saveProgress, history, recordHistory, clearHistory };
}
