import { API_V1_PREFIX, pingEchoResponseSchema, type PingEchoRequest } from '@aiinterviewer/shared';

import { apiRequest } from './client';

/** Reference endpoint (F02-S10); used by the sample form on /ui-kit. */
export function postPingEcho(body: PingEchoRequest) {
  return apiRequest(`${API_V1_PREFIX}/ping/echo`, {
    method: 'POST',
    body,
    schema: pingEchoResponseSchema,
  });
}
