'use client';

import type {
  Template,
  TemplateListItem,
  TemplateStatus,
  UpdateTemplateRequest,
} from '@aiinterviewer/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  approveTemplate,
  createTemplateDraft,
  generateTemplate,
  getTemplate,
  listTemplates,
  regenerateTemplateQuestion,
  updateTemplate,
} from '@/lib/api';

import { queryKeys } from './query-keys';

/** How often the version list is refreshed while a plan is being generated. */
export const GENERATION_POLL_MS = 2_000;

/** Versions whose content exists and can be shown. */
const HAS_CONTENT: readonly TemplateStatus[] = ['DRAFT', 'APPROVED', 'SUPERSEDED'];

export const isGenerating = (versions: TemplateListItem[] | undefined) =>
  versions?.some((v) => v.status === 'GENERATING') ?? false;

/** A job's template versions, newest first. Polls while one is still generating (F08-S8). */
export function useTemplates(jobId: string) {
  return useQuery({
    queryKey: queryKeys.templates.byJob(jobId),
    queryFn: ({ signal }) => listTemplates(jobId, signal),
    select: (res) => res.data,
    refetchInterval: (query) => (isGenerating(query.state.data?.data) ? GENERATION_POLL_MS : false),
  });
}

/** Full content of one version; skipped until it has content (not GENERATING or FAILED). */
export function useTemplate(id: string | undefined, status: TemplateStatus | undefined) {
  return useQuery({
    queryKey: queryKeys.templates.detail(id ?? ''),
    queryFn: ({ signal }) => getTemplate(id!, signal),
    enabled: !!id && !!status && HAS_CONTENT.includes(status),
  });
}

/** Queues a new version; the list then polls until it is DRAFT or FAILED. */
export function useGenerateTemplate(jobId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => generateTemplate(jobId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.templates.byJob(jobId) }),
  });
}

/** Every edit answers with the whole template: cache it and refresh the version list counts. */
function useCacheTemplate(jobId: string) {
  const queryClient = useQueryClient();
  return (template: Template) => {
    queryClient.setQueryData(queryKeys.templates.detail(template.id), template);
    void queryClient.invalidateQueries({ queryKey: queryKeys.templates.byJob(jobId) });
  };
}

/** Saves a new section list for a DRAFT (F08-S9). */
export function useUpdateTemplate(jobId: string, templateId: string) {
  const cache = useCacheTemplate(jobId);
  return useMutation({
    mutationFn: (body: UpdateTemplateRequest) => updateTemplate(templateId, body),
    onSuccess: cache,
  });
}

/** Regenerates one question with the AI (synchronous, a few seconds). */
export function useRegenerateQuestion(jobId: string, templateId: string) {
  const cache = useCacheTemplate(jobId);
  return useMutation({
    mutationFn: ({ questionId, instruction }: { questionId: string; instruction?: string }) =>
      regenerateTemplateQuestion(templateId, questionId, { instruction }),
    onSuccess: cache,
  });
}

/** Approves a DRAFT (F08-S10); the list refetches because another version may be superseded. */
export function useApproveTemplate(jobId: string, templateId: string) {
  const cache = useCacheTemplate(jobId);
  return useMutation({
    mutationFn: (acknowledgeComplianceFlags: boolean) =>
      approveTemplate(templateId, { acknowledgeComplianceFlags }),
    onSuccess: cache,
  });
}

/** Copies a version into a new DRAFT (F08-S10). */
export function useCreateTemplateDraft(jobId: string) {
  const cache = useCacheTemplate(jobId);
  return useMutation({
    mutationFn: (templateId: string) => createTemplateDraft(templateId),
    onSuccess: cache,
  });
}
