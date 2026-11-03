import type { ErrorRequestHandler } from 'express';
import { AppError } from '../errors/app-error.js';
import { logger } from '../logging/logger.js';
import type { ApiErrorResponse } from '../types/dto.js';

// Client errors raised by Express middleware (body-parser: malformed JSON, oversized body, bad
// charset) carry a 4xx `status` and `expose: true`. Answer them with that status and a fixed
// message, as the legacy backend did, instead of treating them as server failures.
const requestErrorBodies: Record<number, { code: string; message: string }> = {
  400: { code: 'BAD_REQUEST', message: 'Invalid request' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported request content' },
};

function middlewareClientError(error: unknown) {
  if (typeof error !== 'object' || error === null || !('expose' in error) || error.expose !== true) return null;
  const status = Number((error as { status?: unknown; statusCode?: unknown }).status ?? (error as { statusCode?: unknown }).statusCode);
  if (!Number.isInteger(status) || status < 400 || status >= 500) return null;
  return { status, ...(requestErrorBodies[status] ?? requestErrorBodies[400]!) };
}

export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {
  const requestId = req.requestId ?? 'unknown';
  if (error instanceof AppError) {
    const body: ApiErrorResponse = { success: false, error: error.message, code: error.code, message: error.message, requestId };
    return res.status(error.statusCode).json(body);
  }

  const clientError = middlewareClientError(error);
  if (clientError) {
    const body: ApiErrorResponse = { success: false, error: clientError.message, code: clientError.code, message: clientError.message, requestId };
    return res.status(clientError.status).json(body);
  }

  logger.error({ err: error, requestId }, 'Unhandled request error');
  const body: ApiErrorResponse = {
    success: false,
    error: 'An unexpected error occurred',
    code: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred',
    requestId,
  };
  return res.status(500).json(body);
};
