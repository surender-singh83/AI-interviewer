import {
  API_V1_PREFIX,
  applicationSchema,
  candidateListItemSchema,
  candidateSchema,
  candidateSessionSchema,
  createApplicationResponseSchema,
  importCandidatesResponseSchema,
  paginatedResponseSchema,
  publicInviteSchema,
  type ApplicationStatus,
  type ConsentRequest,
  type CreateApplicationRequest,
  type CreateCandidateRequest,
  type ListApplicationsQuery,
  type ListCandidatesQuery,
  type UpdateCandidateRequest,
} from '@aiinterviewer/shared';

import { apiRequest, getApiBaseUrl, noContent } from './client';

// F06 — candidates, job pipelines and interview invites.

const CANDIDATES = `${API_V1_PREFIX}/candidates`;
const candidateById = (id: string) => `${CANDIDATES}/${encodeURIComponent(id)}`;
const jobPath = (jobId: string) => `${API_V1_PREFIX}/jobs/${encodeURIComponent(jobId)}`;
const applicationById = (id: string) => `${API_V1_PREFIX}/applications/${encodeURIComponent(id)}`;
const candidateListSchema = paginatedResponseSchema(candidateListItemSchema);
const applicationListSchema = paginatedResponseSchema(applicationSchema);

export function listCandidates(query: ListCandidatesQuery, signal?: AbortSignal) {
  return apiRequest(CANDIDATES, { schema: candidateListSchema, query, signal });
}

export function getCandidate(id: string, signal?: AbortSignal) {
  return apiRequest(candidateById(id), { schema: candidateSchema, signal });
}

export function createCandidate(body: CreateCandidateRequest) {
  return apiRequest(CANDIDATES, { method: 'POST', body, schema: candidateSchema });
}

export function updateCandidate(id: string, body: UpdateCandidateRequest) {
  return apiRequest(candidateById(id), { method: 'PATCH', body, schema: candidateSchema });
}

/** Erases the candidate and all their data. */
export function eraseCandidate(id: string) {
  return apiRequest(candidateById(id), { method: 'DELETE', schema: noContent });
}

export function uploadResume(id: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  return apiRequest(`${candidateById(id)}/resume`, {
    method: 'POST',
    body: form,
    schema: candidateSchema,
  });
}

/** Direct link to download the resume (the browser sends the session cookie). */
export function resumeFileUrl(id: string): string {
  return `${getApiBaseUrl()}${candidateById(id)}/resume`;
}

export function listApplications(
  jobId: string,
  query: ListApplicationsQuery,
  signal?: AbortSignal,
) {
  return apiRequest(`${jobPath(jobId)}/applications`, {
    schema: applicationListSchema,
    query,
    signal,
  });
}

export function createApplication(jobId: string, body: CreateApplicationRequest) {
  return apiRequest(`${jobPath(jobId)}/applications`, {
    method: 'POST',
    body,
    schema: createApplicationResponseSchema,
  });
}

/** CSV import; `dryRun` validates and previews without saving. */
export function importCandidates(jobId: string, file: File, dryRun: boolean) {
  const form = new FormData();
  form.append('file', file);
  return apiRequest(`${jobPath(jobId)}/candidates/import`, {
    method: 'POST',
    body: form,
    query: { dryRun },
    schema: importCandidatesResponseSchema,
  });
}

export function changeApplicationStatus(id: string, status: ApplicationStatus) {
  return apiRequest(`${applicationById(id)}/status`, {
    method: 'POST',
    body: { status },
    schema: applicationSchema,
  });
}

export function sendInvite(id: string) {
  return apiRequest(`${applicationById(id)}/invite`, { method: 'POST', schema: applicationSchema });
}

export function revokeInvite(id: string) {
  return apiRequest(`${applicationById(id)}/invite/revoke`, {
    method: 'POST',
    schema: applicationSchema,
  });
}

// --- Candidate-facing (no staff session: never attempt a refresh) ---

export function getPublicInvite(token: string, signal?: AbortSignal) {
  return apiRequest(`${API_V1_PREFIX}/public/invites/${encodeURIComponent(token)}`, {
    schema: publicInviteSchema,
    signal,
    skipAuthRefresh: true,
  });
}

export function acceptInterviewConsent(token: string, body: ConsentRequest) {
  return apiRequest(`${API_V1_PREFIX}/public/invites/${encodeURIComponent(token)}/consent`, {
    method: 'POST',
    body,
    schema: candidateSessionSchema,
    skipAuthRefresh: true,
  });
}

export function getCandidateSession(signal?: AbortSignal) {
  return apiRequest(`${API_V1_PREFIX}/session`, {
    schema: candidateSessionSchema,
    signal,
    skipAuthRefresh: true,
  });
}
