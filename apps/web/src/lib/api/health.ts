import { healthLiveResponseSchema, healthReadyResponseSchema } from '@aiinterviewer/shared';

import { apiRequest } from './client';

export function getHealthLive(signal?: AbortSignal) {
  return apiRequest('/health/live', { schema: healthLiveResponseSchema, signal });
}

/** Resolves with the readiness report even when a dependency is down (the API answers 503). */
export function getHealthReady(signal?: AbortSignal) {
  return apiRequest('/health/ready', {
    schema: healthReadyResponseSchema,
    signal,
    acceptStatuses: [503],
  });
}
