'use client';

import { useQuery } from '@tanstack/react-query';

import { getHealthLive } from '@/lib/api';

import { queryKeys } from './query-keys';

/** Browser-side liveness check; polls so the status stays current. */
export function useHealthLive() {
  return useQuery({
    queryKey: queryKeys.health.live(),
    queryFn: ({ signal }) => getHealthLive(signal),
    refetchInterval: 15_000,
  });
}
