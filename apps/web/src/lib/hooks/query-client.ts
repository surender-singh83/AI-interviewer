import { QueryCache, QueryClient } from '@tanstack/react-query';

import { isApiError } from '@/lib/api';

const MAX_RETRIES = 2;

/** Retry only failures that might succeed next time: network errors, 5xx and rate limiting. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= MAX_RETRIES) return false;
  if (!isApiError(error)) return false;
  return error.status === 0 || error.status === 429 || error.status >= 500;
}

export interface QueryClientOptions {
  /**
   * Called when a query still gets 401 after the API client's silent refresh, i.e. the session
   * is really gone. The provider sends the user to /login.
   */
  onUnauthorized?: () => void;
}

export function createQueryClient({ onUnauthorized }: QueryClientOptions = {}): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        // Candidate-facing queries (no staff session) opt out with `meta.publicRoute`.
        if (query.meta?.publicRoute) return;
        if (isApiError(error) && error.status === 401) onUnauthorized?.();
      },
    }),
    defaultOptions: {
      queries: {
        // Server Components render first; avoid refetching immediately after hydration.
        staleTime: 30_000,
        retry: shouldRetry,
        refetchOnWindowFocus: true,
      },
      mutations: {
        // Mutations are not idempotent; never retry them automatically.
        retry: false,
      },
    },
  });
}
