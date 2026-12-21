import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createTestApp, testConfig } from '../../../test/helpers';

describe('/docs', () => {
  it('serves the OpenAPI document with the ping and health paths', async () => {
    const res = await request(createTestApp()).get('/docs/openapi.json');

    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining([
        '/health/live',
        '/health/ready',
        '/api/v1/ping',
        '/api/v1/ping/echo',
      ]),
    );
    expect(Object.keys(res.body.components.schemas)).toEqual(
      expect.arrayContaining(['ApiError', 'PingResponse', 'PingEchoRequest']),
    );
    // Zod constraints carry through to the docs.
    expect(res.body.components.schemas.PingEchoRequest.properties.message).toMatchObject({
      type: 'string',
      minLength: 1,
      maxLength: 200,
    });
  });

  it('serves the Swagger UI', async () => {
    const res = await request(createTestApp()).get('/docs/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('swagger-ui');
  });

  it('is not exposed when docs are disabled (production)', async () => {
    const app = createTestApp({ config: testConfig({ docsEnabled: false }) });
    expect((await request(app).get('/docs/openapi.json')).status).toBe(404);
  });
});
