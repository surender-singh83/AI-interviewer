import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { captureLogger, createMiddlewareTestApp } from '../../test/helpers';

describe('requestLogger', () => {
  it('generates a request id, returns it in the header and logs it on every line', async () => {
    const { logger, lines } = captureLogger();
    const app = createMiddlewareTestApp((a) => {
      a.get('/hello', (req, res) => {
        req.log.info('inside handler');
        res.json({ ok: true });
      });
    }, logger);

    const res = await request(app).get('/hello?token=secret-value');

    const requestId = res.headers['x-request-id'];
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) expect(line.requestId).toBe(requestId);

    const completion = lines.find((l) => l.msg === 'request completed');
    expect(completion?.req).toEqual({ id: requestId, method: 'GET', path: '/hello' });
    expect(JSON.stringify(lines)).not.toContain('secret-value');
  });

  it('propagates a safe incoming x-request-id', async () => {
    const app = createMiddlewareTestApp((a) => a.get('/x', (_req, res) => void res.end()));
    const res = await request(app).get('/x').set('x-request-id', 'upstream-123');
    expect(res.headers['x-request-id']).toBe('upstream-123');
  });

  it('replaces an unsafe incoming x-request-id', async () => {
    const app = createMiddlewareTestApp((a) => a.get('/x', (_req, res) => void res.end()));
    const res = await request(app).get('/x').set('x-request-id', 'bad id\twith spaces');
    expect(res.headers['x-request-id']).not.toBe('bad id\twith spaces');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
