'use client';

import type { SessionResponse, UserRole } from '@aiinterviewer/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';

import { getMe, logout } from '@/lib/api';

import { queryKeys } from './query-keys';

/** The signed-in user and their organisation. A 401 here sends the user to /login (QueryProvider). */
export function useCurrentUser() {
  return useQuery({
    queryKey: queryKeys.auth.me(),
    queryFn: ({ signal }) => getMe(signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Role-aware UI: hide actions the user cannot perform. The API enforces the same rules. */
export function useHasRole(...roles: UserRole[]): boolean {
  const { data } = useCurrentUser();
  return !!data && roles.includes(data.user.role);
}

/** Store a session returned by login / signup / accept-invite without refetching it. */
export function useSetSession() {
  const queryClient = useQueryClient();
  return (session: SessionResponse) => queryClient.setQueryData(queryKeys.auth.me(), session);
}

export function useLogout() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: logout,
    // Signed out on the client even if the request failed (e.g. offline): drop all cached data.
    onSettled: () => {
      queryClient.clear();
      router.replace('/login');
      router.refresh();
    },
  });
}
