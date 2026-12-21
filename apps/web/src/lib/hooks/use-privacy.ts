'use client';

import type {
  ListAuditLogsQuery,
  ScoreDistributionQuery,
  UpdateOrgDataSettingsRequest,
} from '@aiinterviewer/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  getOrgDataSettings,
  getScoreDistribution,
  listAuditLogs,
  updateOrgDataSettings,
} from '@/lib/api';

import { queryKeys } from './query-keys';

export function usePrivacyAuditLogs(query: ListAuditLogsQuery, enabled = true) {
  return useQuery({
    queryKey: queryKeys.privacy.auditLogs(query),
    queryFn: ({ signal }) => listAuditLogs(query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useOrgDataSettings(enabled = true) {
  return useQuery({
    queryKey: queryKeys.privacy.settings(),
    queryFn: ({ signal }) => getOrgDataSettings(signal),
    enabled,
  });
}

export function useUpdateOrgDataSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateOrgDataSettingsRequest) => updateOrgDataSettings(body),
    onSuccess: (data) => queryClient.setQueryData(queryKeys.privacy.settings(), data),
  });
}

export function useScoreDistribution(query: ScoreDistributionQuery, enabled = true) {
  return useQuery({
    queryKey: queryKeys.privacy.distribution(query),
    queryFn: ({ signal }) => getScoreDistribution(query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}
