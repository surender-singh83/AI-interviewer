import {
  API_V1_PREFIX,
  jobListItemSchema,
  jobSchema,
  paginatedResponseSchema,
  suggestSkillsResponseSchema,
  type CreateJobRequest,
  type JobStatus,
  type ListJobsQuery,
  type ReplaceJobSkillsRequest,
  type UpdateJobRequest,
} from '@aiinterviewer/shared';

import { apiRequest, getApiBaseUrl } from './client';

const JOBS = `${API_V1_PREFIX}/jobs`;
const jobListSchema = paginatedResponseSchema(jobListItemSchema);
const byId = (id: string) => `${JOBS}/${encodeURIComponent(id)}`;

export function listJobs(query: ListJobsQuery, signal?: AbortSignal) {
  return apiRequest(JOBS, { schema: jobListSchema, query, signal });
}

export function getJob(id: string, signal?: AbortSignal) {
  return apiRequest(byId(id), { schema: jobSchema, signal });
}

export function createJob(body: CreateJobRequest) {
  return apiRequest(JOBS, { method: 'POST', body, schema: jobSchema });
}

export function updateJob(id: string, body: UpdateJobRequest) {
  return apiRequest(byId(id), { method: 'PATCH', body, schema: jobSchema });
}

export function changeJobStatus(id: string, status: JobStatus) {
  return apiRequest(`${byId(id)}/status`, { method: 'POST', body: { status }, schema: jobSchema });
}

export function replaceJobSkills(id: string, body: ReplaceJobSkillsRequest) {
  return apiRequest(`${byId(id)}/skills`, { method: 'PUT', body, schema: jobSchema });
}

/** Uploads a PDF/DOCX; the API replaces the job description with the file's text. */
export function uploadJobDescription(id: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  return apiRequest(`${byId(id)}/jd-upload`, { method: 'POST', body: form, schema: jobSchema });
}

/** Direct link to download the uploaded JD (the browser sends the session cookie). */
export function jobDescriptionFileUrl(id: string): string {
  return `${getApiBaseUrl()}${byId(id)}/jd-file`;
}

/** AI skill suggestions from the job description (F07-S11). Nothing is saved. */
export function suggestJobSkills(id: string) {
  return apiRequest(`${byId(id)}/extract-skills`, {
    method: 'POST',
    schema: suggestSkillsResponseSchema,
  });
}
