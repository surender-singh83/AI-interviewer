import type {
  AuditAction,
  AuditActorType,
  AuditLogEntry,
  AuditResourceType,
  listAuditLogsQuerySchema,
  OrgDataSettings,
  PaginationMeta,
} from '@aiinterviewer/shared';
import { EVALUATION_DISCLAIMER, type ScoreDistribution } from '@aiinterviewer/shared';
import type { z } from 'zod';

import { NotFoundError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { tenantScope, type TenantScope } from '../../lib/tenant';
import type { AuditRecorder } from '../audit/audit.recorder';

import {
  currentOnly,
  MIN_SAMPLE,
  monthRange,
  summariseMonths,
  summariseSkills,
  type DistributionInput,
} from './privacy.distribution';
import type { PrivacyRepository } from './privacy.repository';

type ListAuditLogsInput = z.output<typeof listAuditLogsQuerySchema>;

const DAY_MS = 86_400_000;
/** Candidates erased per query; the job repeats until none are left. */
export const RETENTION_BATCH = 200;

export interface PrivacyServiceDeps {
  repository: PrivacyRepository;
  audit: AuditRecorder;
  /** The F06 erase (rows + stored resume bytes), shared with the manual "Erase candidate". */
  eraseCandidate: (scope: TenantScope, candidateId: string) => Promise<void>;
  logger: Logger;
  now?: () => Date;
}

/** F12: audit-log viewer, retention setting and purge, candidate data export. */
export function createPrivacyService({
  repository,
  audit,
  eraseCandidate,
  logger,
  now = () => new Date(),
}: PrivacyServiceDeps) {
  return {
    async listAuditLogs(
      scope: TenantScope,
      query: ListAuditLogsInput,
    ): Promise<{ data: AuditLogEntry[]; meta: PaginationMeta }> {
      const { page, pageSize, from, to, ...filter } = query;
      const { items, total } = await repository.listAuditLogs(
        scope,
        { ...filter, from: from ? new Date(from) : undefined, to: to ? new Date(to) : undefined },
        { skip: (page - 1) * pageSize, take: pageSize },
      );
      const names = await repository.userNames(scope, [
        ...new Set(items.filter((i) => i.actorType === 'USER' && i.actorId).map((i) => i.actorId!)),
      ]);
      return {
        data: items.map((i) => ({
          id: i.id,
          actorType: i.actorType as AuditActorType,
          actorId: i.actorId,
          actorName: i.actorType === 'USER' && i.actorId ? (names.get(i.actorId) ?? null) : null,
          action: i.action as AuditAction,
          resourceType: i.resourceType as AuditResourceType,
          resourceId: i.resourceId,
          metadata:
            i.metadata && typeof i.metadata === 'object' && !Array.isArray(i.metadata)
              ? (i.metadata as Record<string, unknown>)
              : {},
          ip: i.ip,
          createdAt: i.createdAt.toISOString(),
        })),
        meta: { page, pageSize, total },
      };
    },

    async getSettings(scope: TenantScope): Promise<OrgDataSettings> {
      const retentionDays = await repository.getRetentionDays(scope);
      if (retentionDays === null) throw new NotFoundError('Organisation not found');
      return { retentionDays };
    },

    async updateSettings(scope: TenantScope, input: OrgDataSettings): Promise<OrgDataSettings> {
      await repository.setRetentionDays(scope, input.retentionDays);
      return { retentionDays: input.retentionDays };
    },

    /** F12-S12 — monthly score distributions (whole org or one job) for bias monitoring. */
    async scoreDistribution(
      scope: TenantScope,
      query: { jobId?: string; months: number },
    ): Promise<ScoreDistribution> {
      const job = query.jobId ? await repository.findJobTitle(scope, query.jobId) : null;
      if (query.jobId && !job) throw new NotFoundError('Job not found');
      const months = monthRange(now(), query.months);
      const since = new Date(`${months[0]}-01T00:00:00.000Z`);
      const rows: DistributionInput[] = currentOnly(
        (await repository.listCompletedEvaluations(scope, { since, jobId: query.jobId })).map(
          (e) => ({
            applicationId: e.applicationId,
            completedAt: e.completedAt,
            overallScore: e.overallScore,
            aiOverallScore: e.aiOverallScore,
            recommendation: e.recommendation,
            insufficientData: e.insufficientData,
            skillScores: e.skillScores,
            latestDecision: e.application.decisions[0]?.decision ?? null,
          }),
        ),
      );
      return {
        job,
        months: summariseMonths(rows, months),
        skills: summariseSkills(rows),
        minSample: MIN_SAMPLE,
        disclaimer: EVALUATION_DISCLAIMER,
      };
    },

    /** Everything stored about a candidate, as JSON (data subject access request). */
    async exportCandidate(scope: TenantScope, candidateId: string) {
      const candidate = await repository.findCandidateForExport(scope, candidateId);
      if (!candidate) throw new NotFoundError('Candidate not found');
      return {
        exportedAt: now().toISOString(),
        notice:
          'All data this organisation holds about the candidate in AI Interviewer. AI scores are decision support only; people made every hiring decision.',
        candidate,
      };
    },

    /**
     * F12-S8 — erases candidates with no activity for longer than their organisation's retention
     * period, through the same erase as the manual action. Each erase is audited as SYSTEM.
     */
    async purgeExpired(): Promise<{ organisations: number; erased: number; failed: number }> {
      let erased = 0;
      let failed = 0;
      const orgs = await repository.listRetentionSettings();
      for (const org of orgs) {
        const scope = tenantScope(org.id);
        const cutoff = new Date(now().getTime() - org.retentionDays * DAY_MS);
        const skip = new Set<string>();
        for (;;) {
          const ids = (
            await repository.findExpiredCandidates(scope, cutoff, RETENTION_BATCH + skip.size)
          )
            .filter((id) => !skip.has(id))
            .slice(0, RETENTION_BATCH);
          if (ids.length === 0) break;
          for (const id of ids) {
            try {
              await eraseCandidate(scope, id);
              erased += 1;
              await audit.record({
                orgId: org.id,
                actorType: 'SYSTEM',
                actorId: null,
                action: 'CANDIDATE_PURGED',
                resourceType: 'CANDIDATE',
                resourceId: id,
                metadata: { retentionDays: org.retentionDays },
              });
            } catch (err) {
              failed += 1;
              skip.add(id);
              logger.error(
                {
                  orgId: org.id,
                  candidateId: id,
                  reason: err instanceof Error ? err.name : 'unknown',
                },
                'Retention erase failed',
              );
            }
          }
        }
      }
      return { organisations: orgs.length, erased, failed };
    },
  };
}

export type PrivacyService = ReturnType<typeof createPrivacyService>;
