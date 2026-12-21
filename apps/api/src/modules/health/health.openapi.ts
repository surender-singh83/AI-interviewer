import { healthLiveResponseSchema, healthReadyResponseSchema } from '@aiinterviewer/shared';

import type { OpenAPIRegistry } from '../../lib/openapi-common';

const live = healthLiveResponseSchema.meta({ id: 'HealthLive' });
const ready = healthReadyResponseSchema.meta({ id: 'HealthReady' });

export function registerHealthOpenApi(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/health/live',
    tags: ['Health'],
    summary: 'Liveness: the process is up',
    responses: { 200: { description: 'Alive', content: { 'application/json': { schema: live } } } },
  });

  registry.registerPath({
    method: 'get',
    path: '/health/ready',
    tags: ['Health'],
    summary: 'Readiness: database and Redis are reachable',
    responses: {
      200: { description: 'Ready', content: { 'application/json': { schema: ready } } },
      503: {
        description: 'A dependency is down',
        content: { 'application/json': { schema: ready } },
      },
    },
  });
}
