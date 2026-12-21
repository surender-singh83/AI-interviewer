import { randomUUID } from 'node:crypto';

import {
  canTransitionJob,
  DEFAULT_INTERVIEW_SETTINGS,
  JD_UPLOAD_MAX_BYTES,
  JOB_DESCRIPTION_MAX_LENGTH,
  JOB_STATUS_TRANSITIONS,
  jobOpenBlockers,
  type createJobRequestSchema,
  type listJobsQuerySchema,
  type updateJobRequestSchema,
  type Job,
  type JobListItem,
  type JobSkillInput,
  type JobStatus,
  type PaginationMeta,
  type SuggestSkillsResponse,
} from '@aiinterviewer/shared';
import type { z } from 'zod';

import { cleanFileName, readDocumentUpload, type UploadedFile } from '../../lib/document-upload';
import { BadRequestError, ConflictError, NotFoundError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { StorageNotFoundError, type StorageService } from '../../lib/storage';
import type { TenantScope } from '../../lib/tenant';
import type { AuthenticatedUser } from '../../middleware/auth';
import type { LlmService } from '../llm/llm.service';
import { PROMPT_IDS } from '../llm/prompts';
import type { ExtractSkillsInput, ExtractSkillsOutput } from '../llm/prompts/extract-skills/v1';

import { toJob, toJobListItem } from './jobs.mappers';
import type { JobDetailRow, JobsRepository } from './jobs.repository';

type CreateJobInput = z.output<typeof createJobRequestSchema>;
type UpdateJobInput = z.output<typeof updateJobRequestSchema>;
type ListJobsInput = z.output<typeof listJobsQuerySchema>;

export type { UploadedFile };

const notFound = () => new NotFoundError('Job not found');

function assertEditable(job: { status: JobStatus }): void {
  if (job.status === 'ARCHIVED') {
    throw new ConflictError('Archived jobs are read-only. Unarchive the job to edit it.');
  }
}

export interface JobsServiceDeps {
  repository: JobsRepository;
  storage: StorageService;
  logger: Logger;
  llm: Pick<LlmService, 'generateStructured'>;
}

/** Jobs (F05). Every call is pinned to the caller's tenant scope. */
export function createJobsService({ repository, storage, logger, llm }: JobsServiceDeps) {
  async function load(scope: TenantScope, id: string): Promise<JobDetailRow> {
    const job = await repository.findDetail(scope, id);
    if (!job) throw notFound();
    return job;
  }

  return {
    async list(
      scope: TenantScope,
      query: ListJobsInput,
    ): Promise<{ data: JobListItem[]; meta: PaginationMeta }> {
      const { page, pageSize, status, search } = query;
      const { items, total } = await repository.list(scope, {
        status,
        search,
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { data: items.map(toJobListItem), meta: { page, pageSize, total } };
    },

    async get(scope: TenantScope, id: string): Promise<Job> {
      return toJob(await load(scope, id));
    },

    /** New jobs always start as DRAFT. */
    async create(
      actor: AuthenticatedUser,
      scope: TenantScope,
      input: CreateJobInput,
    ): Promise<Job> {
      const row = await repository.create(scope, {
        fields: {
          title: input.title,
          department: input.department,
          location: input.location,
          employmentType: input.employmentType,
          seniority: input.seniority,
          descriptionText: input.descriptionText,
        },
        skills: input.skills,
        settings: { ...DEFAULT_INTERVIEW_SETTINGS, ...input.settings },
        createdById: actor.id,
      });
      return toJob(row);
    },

    async update(scope: TenantScope, id: string, input: UpdateJobInput): Promise<Job> {
      assertEditable(await load(scope, id));
      const { settings, ...fields } = input;
      const row = await repository.update(scope, id, fields, settings);
      if (!row) throw notFound();
      return toJob(row);
    },

    /** Lifecycle transition (JOB_STATUS_TRANSITIONS). Illegal moves and unmet rules → 409. */
    async changeStatus(scope: TenantScope, id: string, to: JobStatus): Promise<Job> {
      const job = await load(scope, id);
      if (!canTransitionJob(job.status, to)) {
        throw new ConflictError(
          `A ${job.status.toLowerCase()} job cannot be moved to ${to.toLowerCase()}.`,
          {
            from: job.status,
            to,
            allowed: JOB_STATUS_TRANSITIONS[job.status],
          },
        );
      }
      if (to === 'OPEN') {
        const blockers = jobOpenBlockers(job);
        if (blockers.length > 0) {
          throw new ConflictError('This job is not ready to open yet.', { blockers });
        }
      }
      if (!(await repository.setStatus(scope, id, job.status, to))) {
        throw new ConflictError('The job was changed by someone else. Reload and try again.');
      }
      return toJob(await load(scope, id));
    },

    async replaceSkills(scope: TenantScope, id: string, skills: JobSkillInput[]): Promise<Job> {
      const job = await load(scope, id);
      assertEditable(job);
      if (job.status === 'OPEN' && skills.length === 0) {
        throw new ConflictError('An open job needs at least one skill. Close the job first.');
      }
      if (!(await repository.replaceSkills(scope, id, skills))) throw notFound();
      return toJob(await load(scope, id));
    },

    /**
     * Stores a PDF/DOCX job description and replaces the job's description text with the text
     * extracted from it (the recruiter can edit it afterwards).
     */
    async uploadJobDescription(
      actor: AuthenticatedUser,
      scope: TenantScope,
      jobId: string,
      file: UploadedFile,
    ): Promise<Job> {
      assertEditable(await load(scope, jobId));
      const { type, mimeType, text } = await readDocumentUpload(file, {
        maxBytes: JD_UPLOAD_MAX_BYTES,
        maxTextLength: JOB_DESCRIPTION_MAX_LENGTH,
        logger,
        logContext: { jobId },
      });
      if (!text) {
        throw new BadRequestError(
          'No text found in this file. Scanned documents are not supported; paste the text instead.',
        );
      }

      const storageKey = `${scope.orgId}/job-descriptions/${randomUUID()}.${type}`;
      await storage.put(storageKey, file.buffer, mimeType);
      let result: Awaited<ReturnType<JobsRepository['attachJdFile']>>;
      try {
        result = await repository.attachJdFile(scope, jobId, {
          storageKey,
          originalName: cleanFileName(file.originalName, 'job-description'),
          mimeType,
          sizeBytes: file.size,
          extractedText: text,
          createdById: actor.id,
        });
      } catch (err) {
        await storage.delete(storageKey);
        throw err;
      }
      if (!result) {
        await storage.delete(storageKey);
        throw notFound();
      }
      if (result.previous) {
        await storage.delete(result.previous.storageKey).catch((err: unknown) => {
          logger.warn(
            { jobId, reason: err instanceof Error ? err.name : 'unknown' },
            'Old JD file not deleted',
          );
        });
      }
      return toJob(await load(scope, jobId));
    },

    /**
     * AI skill suggestions from the job description (F07-S11). Nothing is saved: the recruiter
     * reviews the suggestions and saves the skills list themselves. Suggestions that repeat an
     * existing skill (ignoring case) are dropped.
     */
    async suggestSkills(scope: TenantScope, id: string): Promise<SuggestSkillsResponse> {
      const job = await load(scope, id);
      assertEditable(job);
      if (!job.descriptionText.trim()) {
        throw new ConflictError('Add a job description first; the suggestions are based on it.');
      }
      const existing = job.skills.map((s) => s.name);
      const { data } = await llm.generateStructured<ExtractSkillsInput, ExtractSkillsOutput>(
        { orgId: scope.orgId },
        PROMPT_IDS.extractSkills,
        {
          title: job.title,
          seniority: job.seniority,
          descriptionText: job.descriptionText,
          existingSkills: existing,
        },
      );
      const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
      const skills = data.skills.filter((s) => {
        const key = s.name.trim().toLowerCase();
        if (taken.has(key)) return false;
        taken.add(key);
        return true;
      });
      return { skills };
    },

    async downloadJobDescription(scope: TenantScope, jobId: string) {
      const file = await repository.findJdFile(scope, jobId);
      if (!file) throw new NotFoundError('This job has no uploaded description file');
      try {
        const data = await storage.get(file.storageKey);
        return { data, mimeType: file.mimeType, originalName: file.originalName };
      } catch (err) {
        if (err instanceof StorageNotFoundError)
          throw new NotFoundError('The file is no longer available');
        throw err;
      }
    },
  };
}

export type JobsService = ReturnType<typeof createJobsService>;
