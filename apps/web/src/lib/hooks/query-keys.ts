import type {
  JobResultsQuery,
  ListAuditLogsQuery,
  ScoreDistributionQuery,
  ListApplicationsQuery,
  ListCandidatesQuery,
  ListJobsQuery,
  PaginationQuery,
  ReviewQueueQuery,
} from '@aiinterviewer/shared';

/**
 * Query-key factory: every TanStack Query key in the app comes from here.
 *
 * Convention: `[resource, scope, ...params]`, most general first, so
 * `invalidateQueries({ queryKey: queryKeys.jobs.all })` clears every jobs query.
 *   queryKeys.jobs.all            → ['jobs']
 *   queryKeys.jobs.list(filters)  → ['jobs', 'list', filters]
 *   queryKeys.jobs.detail(id)     → ['jobs', 'detail', id]
 * Add one block per resource as features land (F05+).
 */
export const queryKeys = {
  health: {
    all: ['health'] as const,
    live: () => [...queryKeys.health.all, 'live'] as const,
    ready: () => [...queryKeys.health.all, 'ready'] as const,
  },
  auth: {
    all: ['auth'] as const,
    me: () => [...queryKeys.auth.all, 'me'] as const,
  },
  org: {
    all: ['org'] as const,
    users: (query: PaginationQuery) => [...queryKeys.org.all, 'users', query] as const,
    invites: () => [...queryKeys.org.all, 'invites'] as const,
  },
  jobs: {
    all: ['jobs'] as const,
    list: (query: ListJobsQuery) => [...queryKeys.jobs.all, 'list', query] as const,
    detail: (id: string) => [...queryKeys.jobs.all, 'detail', id] as const,
  },
  candidates: {
    all: ['candidates'] as const,
    list: (query: ListCandidatesQuery) => [...queryKeys.candidates.all, 'list', query] as const,
    detail: (id: string) => [...queryKeys.candidates.all, 'detail', id] as const,
  },
  applications: {
    all: ['applications'] as const,
    byJob: (jobId: string) => [...queryKeys.applications.all, 'job', jobId] as const,
    list: (jobId: string, query: ListApplicationsQuery) =>
      [...queryKeys.applications.byJob(jobId), query] as const,
  },
  templates: {
    all: ['templates'] as const,
    byJob: (jobId: string) => [...queryKeys.templates.all, 'job', jobId] as const,
    detail: (id: string) => [...queryKeys.templates.all, 'detail', id] as const,
  },
  reports: {
    all: ['reports'] as const,
    dashboard: () => [...queryKeys.reports.all, 'dashboard'] as const,
    reviewQueue: (query: ReviewQueueQuery) =>
      [...queryKeys.reports.all, 'review-queue', query] as const,
    jobResults: (jobId: string, query: JobResultsQuery) =>
      [...queryKeys.reports.all, 'job-results', jobId, query] as const,
    report: (applicationId: string) => [...queryKeys.reports.all, 'report', applicationId] as const,
  },
  interview: {
    all: ['interview'] as const,
    invite: (token: string) => [...queryKeys.interview.all, 'invite', token] as const,
    session: () => [...queryKeys.interview.all, 'session'] as const,
  },
  privacy: {
    all: ['privacy'] as const,
    auditLogs: (query: ListAuditLogsQuery) =>
      [...queryKeys.privacy.all, 'audit-logs', query] as const,
    settings: () => [...queryKeys.privacy.all, 'settings'] as const,
    distribution: (query: ScoreDistributionQuery) =>
      [...queryKeys.privacy.all, 'distribution', query] as const,
  },
} as const;
