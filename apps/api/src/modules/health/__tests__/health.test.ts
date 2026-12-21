import { healthLiveResponseSchema, healthReadyResponseSchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createTestApp, silentLogger, stubPrisma, stubRedis } from '../../../test/helpers';
import { createHealthService } from '../health.service';

describe('GET /health/live', () => {
  it('returns 200 with uptime', async () => {
    const res = await request(createTestApp()).get('/health/live');
    expect(res.status).toBe(200);
    expect(healthLiveResponseSchema.parse(res.body).status).toBe('ok');
  });

  it('does not depend on the database or Redis', async () => {
    const app = createTestApp({
      prisma: stubPrisma({ $queryRaw: vi.fn().mockRejectedValue(new Error('down')) }),
      redis: stubRedis({ status: 'reconnecting' }),
    });
    expect((await request(app).get('/health/live')).status).toBe(200);
  });
});

describe('GET /health/ready', () => {
  it('returns 200 when the database and Redis are reachable', async () => {
    const res = await request(createTestApp()).get('/health/ready');
    expect(res.status).toBe(200);
    expect(healthReadyResponseSchema.parse(res.body)).toMatchObject({
      status: 'ok',
      checks: { database: 'up', redis: 'up' },
    });
  });

  it('returns 503 when the database is down', async () => {
    const app = createTestApp({
      prisma: stubPrisma({ $queryRaw: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) }),
    });
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: 'unavailable',
      checks: { database: 'down', redis: 'up' },
    });
  });

  it('returns 503 when Redis is not connected, without sending a command', async () => {
    const ping = vi.fn();
    const app = createTestApp({ redis: stubRedis({ status: 'reconnecting', ping }) });
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.checks).toEqual({ database: 'up', redis: 'down' });
    expect(ping).not.toHaveBeenCalled();
  });
});

describe('healthService.ready', () => {
  it('treats a hanging dependency as down instead of hanging', async () => {
    const service = createHealthService(
      { pingDatabase: () => new Promise(() => {}), pingRedis: async () => {} },
      silentLogger,
      { checkTimeoutMs: 20 },
    );
    const result = await service.ready();
    expect(result.status).toBe('unavailable');
    expect(result.checks).toEqual({ database: 'down', redis: 'up' });
  });
});
