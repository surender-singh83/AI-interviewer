import type { Router } from 'express';

import { auditRoute, type AuditRule } from './audit.middleware';
import type { AuditRecorder } from './audit.recorder';

type Method = 'get' | 'post' | 'patch' | 'delete';

const body = (req: { body?: unknown }) => (req.body ?? {}) as Record<string, unknown>;
const pick = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : null;

/**
 * F12-S4 — every audited API route, in one reviewable table (paths relative to `/api/v1`).
 * Reads of candidate data, every change to scores or decisions, exports and deletes. Metadata is
 * limited to enum-like values: never names, emails, notes or reasons.
 */
export const AUDITED_ROUTES: readonly (AuditRule & { method: Method; path: string })[] = [
  { method: 'get', path: '/candidates/:id', action: 'CANDIDATE_VIEWED', resourceType: 'CANDIDATE' },
  {
    method: 'patch',
    path: '/candidates/:id',
    action: 'CANDIDATE_UPDATED',
    resourceType: 'CANDIDATE',
    metadata: (req) => ({ fields: Object.keys(body(req)).sort().join(',') }),
  },
  {
    method: 'delete',
    path: '/candidates/:id',
    action: 'CANDIDATE_ERASED',
    resourceType: 'CANDIDATE',
  },
  {
    method: 'get',
    path: '/candidates/:id/export',
    action: 'CANDIDATE_EXPORTED',
    resourceType: 'CANDIDATE',
  },
  {
    method: 'post',
    path: '/candidates/:id/resume',
    action: 'RESUME_UPLOADED',
    resourceType: 'CANDIDATE',
  },
  {
    method: 'get',
    path: '/candidates/:id/resume',
    action: 'RESUME_DOWNLOADED',
    resourceType: 'CANDIDATE',
  },
  {
    method: 'get',
    path: '/candidates/:id/resume/link',
    action: 'RESUME_DOWNLOADED',
    resourceType: 'CANDIDATE',
    metadata: () => ({ via: 'signed-link' }),
  },
  {
    method: 'post',
    path: '/applications/:id/status',
    action: 'APPLICATION_STATUS_CHANGED',
    resourceType: 'APPLICATION',
    metadata: (req) => ({ status: pick(body(req).status) }),
  },
  {
    method: 'post',
    path: '/applications/:id/invite',
    action: 'INVITE_SENT',
    resourceType: 'APPLICATION',
  },
  {
    method: 'get',
    path: '/applications/:id/evaluation',
    action: 'EVALUATION_VIEWED',
    resourceType: 'APPLICATION',
  },
  {
    method: 'post',
    path: '/applications/:id/evaluation/rerun',
    action: 'EVALUATION_RERUN',
    resourceType: 'APPLICATION',
  },
  {
    method: 'post',
    path: '/skill-scores/:id/override',
    action: 'SCORE_OVERRIDDEN',
    resourceType: 'SKILL_SCORE',
    metadata: (req) => ({ newScore: pick(body(req).score) }),
  },
  {
    method: 'get',
    path: '/applications/:id/report',
    action: 'REPORT_VIEWED',
    resourceType: 'APPLICATION',
  },
  {
    method: 'get',
    path: '/applications/:id/report.pdf',
    action: 'REPORT_EXPORTED',
    resourceType: 'APPLICATION',
  },
  {
    method: 'post',
    path: '/applications/:id/decision',
    action: 'DECISION_RECORDED',
    resourceType: 'APPLICATION',
    metadata: (req) => ({ decision: pick(body(req).decision) }),
  },
  {
    method: 'post',
    path: '/applications/:id/notes',
    action: 'NOTE_ADDED',
    resourceType: 'APPLICATION',
  },
  {
    method: 'patch',
    path: '/org/users/:id',
    action: 'USER_UPDATED',
    resourceType: 'USER',
    metadata: (req) => ({ role: pick(body(req).role), status: pick(body(req).status) }),
  },
  {
    method: 'patch',
    path: '/org/settings',
    action: 'ORG_SETTINGS_UPDATED',
    resourceType: 'ORGANIZATION',
    resourceId: (req) => req.user?.orgId ?? null,
    metadata: (req) => ({ retentionDays: pick(body(req).retentionDays) }),
  },
];

/** Installs the audit hooks on the v1 router; call before mounting the module routers. */
export function registerAuditedRoutes(v1: Router, recorder: AuditRecorder): void {
  for (const { method, path, ...rule } of AUDITED_ROUTES) {
    v1[method](path, auditRoute(recorder, rule));
  }
}
