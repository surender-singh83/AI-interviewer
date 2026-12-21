import { API_V1_PREFIX } from '@aiinterviewer/shared';

import { errorResponse, type OpenAPIRegistry } from '../../lib/openapi-common';

import { pingEchoRequestSchema, pingEchoResponseSchema, pingResponseSchema } from './ping.schemas';

const pingResponse = pingResponseSchema.meta({ id: 'PingResponse' });
const echoRequest = pingEchoRequestSchema.meta({ id: 'PingEchoRequest' });
const echoResponse = pingEchoResponseSchema.meta({ id: 'PingEchoResponse' });

export function registerPingOpenApi(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/ping`,
    tags: ['Ping'],
    summary: 'Round trip through every layer, including the database',
    responses: {
      200: { description: 'Pong', content: { 'application/json': { schema: pingResponse } } },
      500: errorResponse('Database unavailable'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/ping/echo`,
    tags: ['Ping'],
    summary: 'Echo a message (demonstrates body validation)',
    request: { body: { content: { 'application/json': { schema: echoRequest } } } },
    responses: {
      200: { description: 'Echoed', content: { 'application/json': { schema: echoResponse } } },
      400: errorResponse('Validation failed'),
    },
  });
}
