import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotFoundError } from '../errors/app-error.js';
import { errorHandler } from './error-handler.js';

describe('errorHandler', () => {
  let baseUrl = '';
  let close: () => void = () => undefined;

  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: '1kb' }));
    app.post('/echo', (req, res) => res.json({ ok: true, body: req.body }));
    app.get('/missing', (_req, _res, next) => next(new NotFoundError('Song not found')));
    app.get('/boom', () => { throw new Error('database password is hunter2'); });
    app.use(errorHandler);
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(() => close());

  const post = (body: string) => fetch(`${baseUrl}/echo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });

  it('answers malformed JSON with 400, not 500', async () => {
    const res = await post('{"email": ');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ success: false, code: 'BAD_REQUEST', error: 'Invalid request' });
  });

  it('answers an oversized body with 413', async () => {
    const res = await post(JSON.stringify({ value: 'x'.repeat(4096) }));
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ success: false, code: 'PAYLOAD_TOO_LARGE' });
  });

  it('keeps AppError status, code and message in the legacy envelope', async () => {
    const res = await fetch(`${baseUrl}/missing`);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ success: false, error: 'Song not found', message: 'Song not found' });
  });

  it('hides unexpected error details', async () => {
    const res = await fetch(`${baseUrl}/boom`);
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(text).not.toContain('hunter2');
    expect(JSON.parse(text)).toMatchObject({ code: 'INTERNAL_ERROR', error: 'An unexpected error occurred' });
  });
});
