'use client';

import type {
  ApplicationStatus,
  ConsentRequest,
  CreateApplicationRequest,
  ListApplicationsQuery,
  ListCandidatesQuery,
  UpdateCandidateRequest,
} from '@aiinterviewer/shared';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';

import {
  acceptInterviewConsent,
  changeApplicationStatus,
  createApplication,
  eraseCandidate,
  getCandidate,
  getCandidateSession,
  getPublicInvite,
  importCandidates,
  listApplications,
  listCandidates,
  revokeInterviewInvite,
  sendInterviewInvite,
  updateCandidate,
  uploadResume,
} from '@/lib/api';

import { useHasRole } from './use-auth';
import { queryKeys } from './query-keys';

/** ADMIN and RECRUITER manage candidates and see their details; VIEWER only sees pipelines. */
export function useCanManageCandidates(): boolean {
  return useHasRole('ADMIN', 'RECRUITER');
}

/** Pipelines and candidate details both show invites and statuses: refresh them together. */
function invalidateCandidateData(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.applications.all });
  void queryClient.invalidateQueries({ queryKey: queryKeys.candidates.all });
}

export function useCandidates(query: ListCandidatesQuery) {
  return useQuery({
    queryKey: queryKeys.candidates.list(query),
    queryFn: ({ signal }) => listCandidates(query, signal),
    placeholderData: keepPreviousData,
  });
}

/** Pass null to skip loading (e.g. a closed drawer). */
export function useCandidate(id: string | null) {
  return useQuery({
    queryKey: queryKeys.candidates.detail(id ?? ''),
    queryFn: ({ signal }) => getCandidate(id!, signal),
    enabled: id !== null,
  });
}

export function useUpdateCandidate(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateCandidateRequest) => updateCandidate(id, body),
    onSuccess: () => invalidateCandidateData(queryClient),
  });
}

export function useUploadResume() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => uploadResume(id, file),
    onSuccess: () => invalidateCandidateData(queryClient),
  });
}

export function useEraseCandidate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => eraseCandidate(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.candidates.detail(id) });
      invalidateCandidateData(queryClient);
    },
  });
}

export function useApplications(jobId: string, query: ListApplicationsQuery) {
  return useQuery({
    queryKey: queryKeys.applications.list(jobId, query),
    queryFn: ({ signal }) => listApplications(jobId, query, signal),
    placeholderData: keepPreviousData,
  });
}

export function useCreateApplication(jobId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateApplicationRequest) => createApplication(jobId, body),
    onSuccess: () => invalidateCandidateData(queryClient),
  });
}

export function useImportCandidates(jobId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, dryRun }: { file: File; dryRun: boolean }) =>
      importCandidates(jobId, file, dryRun),
    onSuccess: (result) => {
      if (!result.dryRun) invalidateCandidateData(queryClient);
    },
  });
}

export function useChangeApplicationStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: ApplicationStatus }) =>
      changeApplicationStatus(id, status),
    onSuccess: () => invalidateCandidateData(queryClient),
  });
}

/** Send or resend; refresh is left to the caller so bulk sends invalidate once. */
export function useSendInvite() {
  const queryClient = useQueryClient();
  return {
    send: (id: string) => sendInterviewInvite(id),
    refresh: () => invalidateCandidateData(queryClient),
  };
}

export function useRevokeInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => revokeInterviewInvite(id),
    onSuccess: () => invalidateCandidateData(queryClient),
  });
}

// --- Candidate-facing ---

export function usePublicInvite(token: string) {
  return useQuery({
    queryKey: queryKeys.interview.invite(token),
    queryFn: ({ signal }) => getPublicInvite(token, signal),
    meta: { publicRoute: true },
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

/** The candidate session, if this browser has one. 401 is a normal answer here. */
export function useCandidateSession(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.interview.session(),
    queryFn: ({ signal }) => getCandidateSession(signal),
    enabled,
    meta: { publicRoute: true },
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function useAcceptConsent(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ConsentRequest) => acceptInterviewConsent(token, body),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.interview.session(), session);
    },
  });
}
