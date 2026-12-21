import {
  API_V1_PREFIX,
  candidateReportSchema,
  dashboardSummarySchema,
  evaluationSchema,
  jobResultsSchema,
  paginatedResponseSchema,
  recordDecisionResponseSchema,
  reviewNoteSchema,
  reviewQueueItemSchema,
  type CreateReviewNoteRequest,
  type JobResultsQuery,
  type OverrideSkillScoreRequest,
  type RecordDecisionRequest,
  type ReviewQueueQuery,
} from '@aiinterviewer/shared';

import { apiRequest, getApiBaseUrl } from './client';

// F11 — dashboard, review queue, job results, candidate reports, decisions and notes; plus the
// F10 evaluation actions the report page offers (override, re-run).

const applicationPath = (id: string) => `${API_V1_PREFIX}/applications/${encodeURIComponent(id)}`;
const reviewQueueSchema = paginatedResponseSchema(reviewQueueItemSchema);

export function getDashboardSummary(signal?: AbortSignal) {
  return apiRequest(`${API_V1_PREFIX}/dashboard/summary`, {
    schema: dashboardSummarySchema,
    signal,
  });
}

export function getReviewQueue(query: ReviewQueueQuery, signal?: AbortSignal) {
  return apiRequest(`${API_V1_PREFIX}/dashboard/review-queue`, {
    schema: reviewQueueSchema,
    query,
    signal,
  });
}

export function getJobResults(jobId: string, query: JobResultsQuery, signal?: AbortSignal) {
  return apiRequest(`${API_V1_PREFIX}/jobs/${encodeURIComponent(jobId)}/results`, {
    schema: jobResultsSchema,
    query,
    signal,
  });
}

export function getCandidateReport(applicationId: string, signal?: AbortSignal) {
  return apiRequest(`${applicationPath(applicationId)}/report`, {
    schema: candidateReportSchema,
    signal,
  });
}

/** Direct link to the PDF (the browser sends the session cookie). */
export function candidateReportPdfUrl(applicationId: string): string {
  return `${getApiBaseUrl()}${applicationPath(applicationId)}/report.pdf`;
}

export function recordDecision(applicationId: string, body: RecordDecisionRequest) {
  return apiRequest(`${applicationPath(applicationId)}/decision`, {
    method: 'POST',
    body,
    schema: recordDecisionResponseSchema,
  });
}

export function addReviewNote(applicationId: string, body: CreateReviewNoteRequest) {
  return apiRequest(`${applicationPath(applicationId)}/notes`, {
    method: 'POST',
    body,
    schema: reviewNoteSchema,
  });
}

export function overrideSkillScore(skillScoreId: string, body: OverrideSkillScoreRequest) {
  return apiRequest(`${API_V1_PREFIX}/skill-scores/${encodeURIComponent(skillScoreId)}/override`, {
    method: 'POST',
    body,
    schema: evaluationSchema,
  });
}

export function rerunEvaluation(applicationId: string) {
  return apiRequest(`${applicationPath(applicationId)}/evaluation/rerun`, {
    method: 'POST',
    schema: evaluationSchema,
  });
}
