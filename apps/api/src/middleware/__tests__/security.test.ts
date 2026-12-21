import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createTestApp, testConfig } from '../../test/helpers';

describe('security baseline', () => {
  it('rejects a disallowed origin with a standard 403', async () => {
    const res = await request(createTestApp())
      .get('/health/live')
      .set('Origin', 'https://evil.example.com');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'Origin not allowed' });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows a configured origin with credentials and exposes the request id', async () => {
    const res = await request(createTestApp())
      .get('/health/live')
      .set('Origin', 'http://localhost:3000');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-expose-headers']).toContain('x-request-id');
  });

  it('answers CORS preflight for an allowed origin', async () => {
    const res = await request(createTestApp())
      .options('/api/v1/anything')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'POST');
    expect(res.status).toBe(204);
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(createTestApp()).get('/health/live');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('rate limits non-health routes with a standard 429', async () => {
    const app = createTestApp({ config: testConfig({ rateLimit: { windowMs: 60_000, max: 2 } }) });
    await request(app).get('/api/v1/nothing');
    await request(app).get('/api/v1/nothing');
    const res = await request(app).get('/api/v1/nothing');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('never rate limits health probes', async () => {
    const app = createTestApp({ config: testConfig({ rateLimit: { windowMs: 60_000, max: 1 } }) });
    for (let i = 0; i < 3; i++) {
      expect((await request(app).get('/health/live')).status).toBe(200);
    }
  });
});

describe('F12-S2 security headers', () => {
  it('locks the API down: no content may load, no framing, HSTS, no referrer', async () => {
    const res = await request(createTestApp()).get('/health/live');
    const csp = res.headers['content-security-policy'] as string;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers['strict-transport-security']).toBe('max-age=63072000; includeSubDomains');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('gives the API docs page a self-only policy so Swagger UI can run', async () => {
    const res = await request(createTestApp({ config: testConfig({ docsEnabled: true }) })).get(
      '/docs/',
    );
    const csp = res.headers['content-security-policy'] as string;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
  });
});
