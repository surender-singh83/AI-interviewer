import {
  API_V1_PREFIX,
  auditLogEntrySchema,
  orgDataSettingsSchema,
  paginatedResponseSchema,
  scoreDistributionSchema,
  type ListAuditLogsQuery,
  type ScoreDistributionQuery,
  type UpdateOrgDataSettingsRequest,
} from '@aiinterviewer/shared';

import { apiRequest, getApiBaseUrl } from './client';

// F12 — audit log viewer, data retention settings, candidate data export, score distribution.

const auditLogListSchema = paginatedResponseSchema(auditLogEntrySchema);

export function listAuditLogs(query: ListAuditLogsQuery, signal?: AbortSignal) {
  return apiRequest(`${API_V1_PREFIX}/audit-logs`, { schema: auditLogListSchema, query, signal });
}

export function getOrgDataSettings(signal?: AbortSignal) {
  return apiRequest(`${API_V1_PREFIX}/org/settings`, { schema: orgDataSettingsSchema, signal });
}

export function updateOrgDataSettings(body: UpdateOrgDataSettingsRequest) {
  return apiRequest(`${API_V1_PREFIX}/org/settings`, {
    method: 'PATCH',
    body,
    schema: orgDataSettingsSchema,
  });
}

export function getScoreDistribution(query: ScoreDistributionQuery, signal?: AbortSignal) {
  return apiRequest(`${API_V1_PREFIX}/insights/score-distribution`, {
    schema: scoreDistributionSchema,
    query,
    signal,
  });
}

/** Download of everything held about a candidate (the browser sends the session cookie). */
export function candidateExportUrl(candidateId: string): string {
  return `${getApiBaseUrl()}${API_V1_PREFIX}/candidates/${encodeURIComponent(candidateId)}/export`;
}
