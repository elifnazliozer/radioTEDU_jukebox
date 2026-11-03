import type { Response } from 'express';

// Legacy response envelopes (backend/src/utils/response.ts) kept for client compatibility.
export function sendLegacySuccess(res: Response, data: unknown, message?: string, status = 200) {
  return res.status(status).json({ success: true, data, message });
}

export function sendLegacyError(res: Response, error: string, status = 400, code?: string) {
  return res.status(status).json({ success: false, error, code });
}
