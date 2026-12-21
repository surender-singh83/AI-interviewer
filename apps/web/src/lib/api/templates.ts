import {
  API_V1_PREFIX,
  type ApproveTemplateRequest,
  type RegenerateQuestionRequest,
  templateListResponseSchema,
  templateSchema,
  templateStatusResponseSchema,
  type UpdateTemplateRequest,
} from '@aiinterviewer/shared';

import { apiRequest } from './client';

// Interview templates (F08). Generation is async: start it, then poll the list/status.

const enc = encodeURIComponent;
const jobTemplates = (jobId: string) => `${API_V1_PREFIX}/jobs/${enc(jobId)}/templates`;
const template = (id: string) => `${API_V1_PREFIX}/templates/${enc(id)}`;

/** Every version of the job's template, newest first. */
export function listTemplates(jobId: string, signal?: AbortSignal) {
  return apiRequest(jobTemplates(jobId), { schema: templateListResponseSchema, signal });
}

export function getTemplate(id: string, signal?: AbortSignal) {
  return apiRequest(template(id), { schema: templateSchema, signal });
}

/** Queues a new version (202, status GENERATING). */
export function generateTemplate(jobId: string) {
  return apiRequest(`${jobTemplates(jobId)}/generate`, {
    method: 'POST',
    schema: templateStatusResponseSchema,
  });
}

/** Replaces the sections and/or rubric of a DRAFT (changed questions are re-reviewed). */
export function updateTemplate(id: string, body: UpdateTemplateRequest) {
  return apiRequest(template(id), { method: 'PATCH', body, schema: templateSchema });
}

/** Asks the AI for a new version of one question; answers with the whole template. */
export function regenerateTemplateQuestion(
  id: string,
  questionId: string,
  body: RegenerateQuestionRequest,
) {
  return apiRequest(`${template(id)}/questions/${enc(questionId)}/regenerate`, {
    method: 'POST',
    body,
    schema: templateSchema,
  });
}

/**
 * Approves a DRAFT; the job's previously approved version becomes SUPERSEDED. 409 with
 * `details.problems` (plan breaks the job settings) or `details.flaggedQuestions` (needs
 * `acknowledgeComplianceFlags`).
 */
export function approveTemplate(id: string, body: ApproveTemplateRequest) {
  return apiRequest(`${template(id)}/approve`, { method: 'POST', body, schema: templateSchema });
}

/** Starts a new DRAFT version copied from this one (how an approved plan is changed). */
export function createTemplateDraft(id: string) {
  return apiRequest(`${template(id)}/drafts`, { method: 'POST', schema: templateSchema });
}
