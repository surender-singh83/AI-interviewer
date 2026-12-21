'use client';

import type {
  CreateJobRequest,
  Job,
  JobStatus,
  ListJobsQuery,
  ReplaceJobSkillsRequest,
  UpdateJobRequest,
} from '@aiinterviewer/shared';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';

import {
  changeJobStatus,
  createJob,
  getJob,
  listJobs,
  replaceJobSkills,
  suggestJobSkills,
  updateJob,
  uploadJobDescription,
} from '@/lib/api';

import { useHasRole } from './use-auth';
import { queryKeys } from './query-keys';

/** ADMIN and RECRUITER manage jobs; VIEWER is read-only (the API enforces the same). */
export function useCanEditJobs(): boolean {
  return useHasRole('ADMIN', 'RECRUITER');
}

export function useJobs(query: ListJobsQuery) {
  return useQuery({
    queryKey: queryKeys.jobs.list(query),
    queryFn: ({ signal }) => listJobs(query, signal),
    placeholderData: keepPreviousData,
  });
}

/** Pass an empty id to skip loading (e.g. the wizard before the job exists). */
export function useJob(id: string) {
  return useQuery({
    queryKey: queryKeys.jobs.detail(id),
    queryFn: ({ signal }) => getJob(id, signal),
    enabled: id !== '',
  });
}

/** Every job mutation returns the full job: cache it, and refresh lists in the background. */
function storeJob(queryClient: QueryClient, job: Job): void {
  queryClient.setQueryData(queryKeys.jobs.detail(job.id), job);
  void queryClient.invalidateQueries({ queryKey: [...queryKeys.jobs.all, 'list'] });
}

export function useCreateJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateJobRequest) => createJob(body),
    onSuccess: (job) => storeJob(queryClient, job),
  });
}

export function useUpdateJob(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateJobRequest) => updateJob(id, body),
    onSuccess: (job) => storeJob(queryClient, job),
  });
}

export function useReplaceJobSkills(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ReplaceJobSkillsRequest) => replaceJobSkills(id, body),
    onSuccess: (job) => storeJob(queryClient, job),
  });
}

export function useChangeJobStatus(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (status: JobStatus) => changeJobStatus(id, status),
    onSuccess: (job) => storeJob(queryClient, job),
  });
}

export function useUploadJobDescription(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => uploadJobDescription(id, file),
    onSuccess: (job) => storeJob(queryClient, job),
  });
}

/** AI skill suggestions (F07-S11): a mutation because each call costs tokens; never cached. */
export function useSuggestSkills(id: string) {
  return useMutation({ mutationFn: () => suggestJobSkills(id) });
}
