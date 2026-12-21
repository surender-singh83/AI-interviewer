'use client';

import type {
  CreateInviteRequest,
  PaginationQuery,
  UpdateOrgUserRequest,
} from '@aiinterviewer/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { createInvite, listInvites, listOrgUsers, revokeInvite, updateOrgUser } from '@/lib/api';

import { queryKeys } from './query-keys';

export function useOrgUsers(query: PaginationQuery) {
  return useQuery({
    queryKey: queryKeys.org.users(query),
    queryFn: ({ signal }) => listOrgUsers(query, signal),
    placeholderData: keepPreviousData,
  });
}

export function useInvites() {
  return useQuery({
    queryKey: queryKeys.org.invites(),
    queryFn: ({ signal }) => listInvites(signal),
    select: (res) => res.data,
  });
}

export function useUpdateOrgUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateOrgUserRequest }) =>
      updateOrgUser(id, patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.org.all }),
  });
}

export function useCreateInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateInviteRequest) => createInvite(body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.org.invites() }),
  });
}

export function useRevokeInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => revokeInvite(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.org.invites() }),
  });
}
