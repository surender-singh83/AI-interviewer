import { pingEchoResponseSchema, pingResponseSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createTestApp, stubPrisma } from '../../../test/helpers';

const dbTime = new Date('2026-01-01T10:00:00.000Z');

describe('GET /api/v1/ping', () => {
  it('returns pong with the database time', async () => {
    const app = createTestApp({
      prisma: stubPrisma({ $queryRaw: vi.fn().mockResolvedValue([{ now: dbTime }]) }),
    });

    const res = await request(app).get('/api/v1/ping');

    expect(res.status).toBe(200);
    expect(pingResponseSchema.parse(res.body)).toMatchObject({
      message: 'pong',
      databaseTime: '2026-01-01T10:00:00.000Z',
    });
  });

  it('returns a standard 500 when the database fails', async () => {
    const app = createTestApp({
      prisma: stubPrisma({ $queryRaw: vi.fn().mockRejectedValue(new Error('connection lost')) }),
    });

    const res = await request(app).get('/api/v1/ping');

    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({ code: 'INTERNAL_ERROR', requestId: expect.any(String) });
  });
});

describe('POST /api/v1/ping/echo', () => {
  it('echoes a trimmed message', async () => {
    const res = await request(createTestApp())
      .post('/api/v1/ping/echo')
      .send({ message: '  hello  ' });

    expect(res.status).toBe(200);
    expect(pingEchoResponseSchema.parse(res.body)).toEqual({ echo: 'hello', length: 5 });
  });

  it('rejects an empty message with 400 and field details', async () => {
    const res = await request(createTestApp()).post('/api/v1/ping/echo').send({ message: '   ' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual([
      expect.objectContaining({ location: 'body', path: 'message', code: 'too_small' }),
    ]);
  });

  it('rejects a missing body', async () => {
    const res = await request(createTestApp()).post('/api/v1/ping/echo');
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toMatchObject({ path: 'message' });
  });
});
