import { apiErrorResponseSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { ConflictError, NotFoundError } from '../../lib/errors';
import { captureLogger, createMiddlewareTestApp } from '../../test/helpers';

describe('errorHandler', () => {
  it('maps a thrown NotFoundError to 404 with the standard shape and requestId', async () => {
    const app = createMiddlewareTestApp((a) => {
      a.get('/thing', () => {
        throw new NotFoundError('Thing not found');
      });
    });

    const res = await request(app).get('/thing');

    expect(res.status).toBe(404);
    expect(apiErrorResponseSchema.parse(res.body)).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Thing not found',
        requestId: res.headers['x-request-id'],
      },
    });
  });

  it('handles errors from async handlers (rejected promises)', async () => {
    const app = createMiddlewareTestApp((a) => {
      a.post('/things', async () => {
        await Promise.resolve();
        throw new ConflictError('Already exists', { field: 'email' });
      });
    });

    const res = await request(app).post('/things');

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'CONFLICT', details: { field: 'email' } });
  });

  it('hides unexpected errors behind a generic 500 and logs them', async () => {
    const { logger, lines } = captureLogger();
    const app = createMiddlewareTestApp((a) => {
      a.get('/boom', () => {
        throw new Error('db password is hunter2');
      });
    }, logger);

    const res = await request(app).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
    });
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
    expect(lines.some((l) => l.msg === 'Unhandled error' && l.level === 50)).toBe(true);
  });

  it('returns 404 in the standard shape for unknown routes', async () => {
    const res = await request(createMiddlewareTestApp(() => {})).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Route GET /nope not found',
    });
  });

  it('returns 400 for malformed JSON', async () => {
    const app = createMiddlewareTestApp((a) => a.post('/json', (_req, res) => void res.end()));
    const res = await request(app)
      .post('/json')
      .set('content-type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', message: 'Malformed JSON body' });
  });

  it('returns 413 when the body exceeds the limit', async () => {
    const app = createMiddlewareTestApp((a) => a.post('/json', (_req, res) => void res.end()));
    const res = await request(app)
      .post('/json')
      .send({ big: 'x'.repeat(2_000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
