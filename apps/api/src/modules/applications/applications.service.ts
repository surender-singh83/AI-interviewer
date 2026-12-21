import {
  canTransitionApplication,
  INVITABLE_APPLICATION_STATUSES,
  APPLICATION_STATUS_TRANSITIONS,
  type Application,
  type ApplicationStatus,
  type CreateApplicationResponse,
  type createApplicationRequestSchema,
  type ImportCandidatesResponse,
  type JobStatus,
  type listApplicationsQuerySchema,
  type PaginationMeta,
} from '@aiinterviewer/shared';
import type { z } from 'zod';

import type { AppConfig } from '../../config';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
} from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { mailErrorInfo, type Mailer } from '../../lib/mailer';
import { isUniqueViolation } from '../../lib/prisma';
import type { TenantScope } from '../../lib/tenant';
import { createToken } from '../../lib/tokens';
import type { AuthenticatedUser } from '../../middleware/auth';

import { interviewInviteEmail } from './applications.emails';
import { toApplication } from './applications.mappers';
import type { ApplicationsRepository } from './applications.repository';
import { parseCandidateCsv, toImportRowResult } from './candidate-import';

type CreateApplicationInput = z.output<typeof createApplicationRequestSchema>;
type ListApplicationsInput = z.output<typeof listApplicationsQuerySchema>;

const DAY_MS = 24 * 60 * 60 * 1000;
const jobNotFound = () => new NotFoundError('Job not found');
const notFound = () => new NotFoundError('Application not found');

function assertJobAcceptsCandidates(job: { status: JobStatus }): void {
  if (job.status === 'ARCHIVED') {
    throw new ConflictError('Archived jobs are read-only. Unarchive the job to add candidates.');
  }
}

export interface ApplicationsServiceDeps {
  repository: ApplicationsRepository;
  config: Pick<AppConfig, 'webAppUrl' | 'candidates'>;
  mailer: Mailer;
  logger: Logger;
  now?: () => Date;
}

/**
 * Job pipelines (F06): attaching candidates, manual status changes, CSV import and interview
 * invites. Logs carry ids only, never candidate PII. Every call is pinned to the tenant scope.
 */
export function createApplicationsService({
  repository,
  config,
  mailer,
  logger,
  now = () => new Date(),
}: ApplicationsServiceDeps) {
  async function loadJob(scope: TenantScope, jobId: string) {
    const job = await repository.findJob(scope, jobId);
    if (!job) throw jobNotFound();
    return job;
  }

  async function load(scope: TenantScope, id: string): Promise<Application> {
    await repository.expireStale(scope, now(), { id });
    const row = await repository.findItem(scope, id);
    if (!row) throw notFound();
    return toApplication(row, now());
  }

  return {
    async list(
      scope: TenantScope,
      jobId: string,
      query: ListApplicationsInput,
    ): Promise<{ data: Application[]; meta: PaginationMeta }> {
      await loadJob(scope, jobId);
      await repository.expireStale(scope, now(), { jobId });
      const { page, pageSize, status, search } = query;
      const { items, total } = await repository.list(scope, jobId, {
        status,
        search,
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      const at = now();
      return { data: items.map((r) => toApplication(r, at)), meta: { page, pageSize, total } };
    },

    /**
     * Adds a candidate to a job. A new candidate whose email already exists in the organisation
     * reuses that candidate (their details are not changed). Already in the job → 409.
     */
    async create(
      scope: TenantScope,
      jobId: string,
      input: CreateApplicationInput,
    ): Promise<CreateApplicationResponse> {
      assertJobAcceptsCandidates(await loadJob(scope, jobId));

      let candidateId: string;
      let candidateCreated = false;
      if (input.candidateId) {
        const found = await repository.findCandidate(scope, input.candidateId);
        if (!found) throw new NotFoundError('Candidate not found');
        candidateId = found.id;
      } else {
        const fields = input.candidate!;
        const existing = await repository.findCandidateByEmail(scope, fields.email);
        if (existing) {
          candidateId = existing.id;
        } else {
          try {
            candidateId = (await repository.createCandidate(scope, fields)).id;
            candidateCreated = true;
          } catch (err) {
            // Created concurrently by someone else: reuse it.
            if (!isUniqueViolation(err)) throw err;
            const raced = await repository.findCandidateByEmail(scope, fields.email);
            if (!raced) throw err;
            candidateId = raced.id;
          }
        }
      }

      try {
        const row = await repository.create(scope, jobId, candidateId);
        if (!row) throw notFound();
        return { application: toApplication(row, now()), candidateCreated };
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictError('This candidate is already in this job.', { candidateId });
        }
        throw err;
      }
    },

    /** Manual pipeline moves (APPLICATION_STATUS_TRANSITIONS); anything else → 409. */
    async changeStatus(scope: TenantScope, id: string, to: ApplicationStatus) {
      const current = await load(scope, id);
      if (!canTransitionApplication(current.status, to)) {
        throw new ConflictError(
          `A candidate in status ${current.status.toLowerCase().replace('_', ' ')} cannot be moved to ${to.toLowerCase().replace('_', ' ')}.`,
          { from: current.status, to, allowed: APPLICATION_STATUS_TRANSITIONS[current.status] },
        );
      }
      if (!(await repository.setStatus(scope, id, current.status, to))) {
        throw new ConflictError('The candidate was changed by someone else. Reload and try again.');
      }
      return load(scope, id);
    },

    /**
     * Sends (or resends) the interview invite. Resending revokes the previous link, so only the
     * newest one works. The job must be open and have an APPROVED interview template (F08-S11).
     */
    async sendInvite(actor: AuthenticatedUser, scope: TenantScope, id: string) {
      await repository.expireStale(scope, now(), { id });
      const app = await repository.findForInvite(scope, id);
      if (!app) throw notFound();
      if (app.job.status !== 'OPEN') {
        throw new ConflictError('Open the job before inviting candidates.');
      }
      // F08-S11: every candidate of a job gets the same approved interview plan.
      if (app.job.templates.length === 0) {
        throw new ConflictError(
          'Approve an interview template for this job before inviting candidates.',
          { reason: 'TEMPLATE_NOT_APPROVED' },
        );
      }
      if (!INVITABLE_APPLICATION_STATUSES.includes(app.status)) {
        throw new ConflictError(
          `An invite cannot be sent to a candidate in status ${app.status.toLowerCase().replace('_', ' ')}.`,
        );
      }

      const at = now();
      const { token, tokenHash } = createToken();
      const expiresAt = new Date(at.getTime() + config.candidates.inviteTtlDays * DAY_MS);
      const inviteId = await repository.issueInvite(
        scope,
        id,
        { tokenHash, expiresAt, sentById: actor.id },
        INVITABLE_APPLICATION_STATUSES,
        at,
      );
      if (!inviteId) {
        throw new ConflictError('The candidate was changed by someone else. Reload and try again.');
      }

      const link = `${config.webAppUrl}/interview/${encodeURIComponent(token)}`;
      try {
        await mailer.send(
          interviewInviteEmail(app.candidate.email, {
            firstName: app.candidate.firstName,
            orgName: app.job.org.name,
            jobTitle: app.job.title,
            durationMinutes: app.job.settings?.durationMinutes ?? 30,
            link,
            expiresAt,
          }),
        );
      } catch (err) {
        logger.error(
          { applicationId: id, inviteId, ...mailErrorInfo(err) },
          'Failed to send interview invite',
        );
        throw new ServiceUnavailableError(
          'The invite was created but the email could not be sent. Try resending it.',
        );
      }
      await repository.markInviteSent(inviteId, now());
      return load(scope, id);
    },

    async revokeInvite(scope: TenantScope, id: string) {
      if (!(await repository.revokeInvite(scope, id, now()))) {
        await load(scope, id); // 404 if it does not exist
        throw new ConflictError('This candidate has no active invite to revoke.');
      }
      return load(scope, id);
    },

    /**
     * CSV import (S4). Valid rows are upserted by email and added to the job; invalid rows are
     * reported and skipped. With `dryRun` nothing is written (the UI preview).
     */
    async importCsv(
      scope: TenantScope,
      jobId: string,
      file: { buffer: Buffer },
      dryRun: boolean,
    ): Promise<ImportCandidatesResponse> {
      assertJobAcceptsCandidates(await loadJob(scope, jobId));
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(file.buffer);
      } catch {
        throw new BadRequestError('Save the CSV file with UTF-8 encoding and try again.');
      }
      const rows = parseCandidateCsv(text);
      const valid = rows.flatMap((r) => (r.fields ? [r.fields] : []));

      const existing = await repository.findCandidatesByEmail(
        scope,
        valid.map((f) => f.email),
      );
      const idByEmail = new Map(existing.map((c) => [c.email, c.id]));
      const inJob = new Set(
        (
          await repository.findJobCandidateIds(
            scope,
            jobId,
            existing.map((c) => c.id),
          )
        ).map((a) => a.candidateId),
      );

      const results = rows.map((row) => {
        const id = row.fields ? idByEmail.get(row.fields.email) : undefined;
        return toImportRowResult(row, {
          exists: id !== undefined,
          inJob: id !== undefined && inJob.has(id),
        });
      });

      let addedToJob = results.filter((r) => r.outcome !== 'ERROR' && !r.alreadyInJob).length;
      if (!dryRun && valid.length > 0) {
        addedToJob = await repository.importCandidates(scope, jobId, valid);
        logger.info({ jobId, rows: valid.length, addedToJob }, 'Candidates imported');
      }

      return {
        dryRun,
        summary: {
          total: rows.length,
          valid: valid.length,
          invalid: rows.length - valid.length,
          created: results.filter((r) => r.outcome === 'CREATE').length,
          updated: results.filter((r) => r.outcome === 'UPDATE').length,
          addedToJob,
        },
        rows: results,
      };
    },
  };
}

export type ApplicationsService = ReturnType<typeof createApplicationsService>;
