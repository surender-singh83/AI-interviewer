'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useState, type ReactNode } from 'react';

import { loginUrl } from '@/lib/auth/redirects';
import { createQueryClient } from '@/lib/hooks/query-client';

/** Session is gone (refresh failed too): go to /login and come back here afterwards. */
function redirectToLogin(): void {
  const { pathname, search } = window.location;
  if (pathname === '/login') return;
  window.location.assign(loginUrl(`${pathname}${search}`));
}

export function QueryProvider({ children }: { children: ReactNode }) {
  // One client per browser session (and per request on the server), never shared between users.
  const [queryClient] = useState(() => createQueryClient({ onUnauthorized: redirectToLogin }));

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {process.env.NODE_ENV === 'development' && (
        <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-right" />
      )}
    </QueryClientProvider>
  );
}
