'use client';

import type {
  CandidateReport,
  CreateReviewNoteRequest,
  JobResultsQuery,
  OverrideSkillScoreRequest,
  RecordDecisionRequest,
  ReviewQueueQuery,
} from '@aiinterviewer/shared';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';

import {
  addReviewNote,
  getCandidateReport,
  getDashboardSummary,
  getJobResults,
  getReviewQueue,
  overrideSkillScore,
  recordDecision,
  rerunEvaluation,
} from '@/lib/api';

import { useHasRole } from './use-auth';
import { queryKeys } from './query-keys';

/** Decisions, notes, overrides and re-runs need ADMIN or RECRUITER (the API enforces it too). */
export function useCanReview(): boolean {
  return useHasRole('ADMIN', 'RECRUITER');
}

/** A decision or score change shows up on the dashboard, results and pipeline: refresh them all. */
function invalidateReviewData(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.reports.all });
  void queryClient.invalidateQueries({ queryKey: queryKeys.applications.all });
}

export function useDashboardSummary() {
  return useQuery({
    queryKey: queryKeys.reports.dashboard(),
    queryFn: ({ signal }) => getDashboardSummary(signal),
    refetchInterval: 60_000,
  });
}

export function useReviewQueue(query: ReviewQueueQuery) {
  return useQuery({
    queryKey: queryKeys.reports.reviewQueue(query),
    queryFn: ({ signal }) => getReviewQueue(query, signal),
    placeholderData: keepPreviousData,
  });
}

export function useJobResults(jobId: string, query: JobResultsQuery) {
  return useQuery({
    queryKey: queryKeys.reports.jobResults(jobId, query),
    queryFn: ({ signal }) => getJobResults(jobId, query, signal),
    placeholderData: keepPreviousData,
  });
}

const evaluationRunning = (report: CandidateReport | undefined) =>
  report?.evaluation?.status === 'PENDING' || report?.evaluation?.status === 'RUNNING';

/** The full report; polls while an evaluation is queued or running. */
export function useCandidateReport(applicationId: string) {
  return useQuery({
    queryKey: queryKeys.reports.report(applicationId),
    queryFn: ({ signal }) => getCandidateReport(applicationId, signal),
    refetchInterval: (query) => (evaluationRunning(query.state.data) ? 3_000 : false),
  });
}

export function useRecordDecision(applicationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RecordDecisionRequest) => recordDecision(applicationId, body),
    onSuccess: () => invalidateReviewData(queryClient),
  });
}

export function useAddReviewNote(applicationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateReviewNoteRequest) => addReviewNote(applicationId, body),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.reports.report(applicationId) }),
  });
}

export function useOverrideSkillScore() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: OverrideSkillScoreRequest & { id: string }) =>
      overrideSkillScore(id, body),
    onSuccess: () => invalidateReviewData(queryClient),
  });
}

export function useRerunEvaluation(applicationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => rerunEvaluation(applicationId),
    onSuccess: () => invalidateReviewData(queryClient),
  });
}
