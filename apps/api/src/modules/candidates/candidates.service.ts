import { randomUUID } from 'node:crypto';

import {
  RESUME_TEXT_MAX_LENGTH,
  RESUME_UPLOAD_MAX_BYTES,
  type Candidate,
  type CandidateListItem,
  type createCandidateRequestSchema,
  type listCandidatesQuerySchema,
  type PaginationMeta,
  type updateCandidateRequestSchema,
} from '@aiinterviewer/shared';
import type { z } from 'zod';

import { cleanFileName, readDocumentUpload, type UploadedFile } from '../../lib/document-upload';
import { ConflictError, NotFoundError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { isUniqueViolation } from '../../lib/prisma';
import { StorageNotFoundError, type StorageService } from '../../lib/storage';
import type { TenantScope } from '../../lib/tenant';
import type { AuthenticatedUser } from '../../middleware/auth';

import { toCandidate, toCandidateListItem } from './candidates.mappers';
import type { CandidatesRepository } from './candidates.repository';

type CreateCandidateInput = z.output<typeof createCandidateRequestSchema>;
type UpdateCandidateInput = z.output<typeof updateCandidateRequestSchema>;
type ListCandidatesInput = z.output<typeof listCandidatesQuerySchema>;

const notFound = () => new NotFoundError('Candidate not found');
const duplicateEmail = () =>
  new ConflictError('A candidate with this email already exists in your organisation.');

export interface CandidatesServiceDeps {
  repository: CandidatesRepository;
  storage: StorageService;
  logger: Logger;
  now?: () => Date;
}

/**
 * Candidates (F06). Candidate data is PII: log ids only, never names, emails or resume text.
 * Every call is pinned to the caller's tenant scope.
 */
export function createCandidatesService({
  repository,
  storage,
  logger,
  now = () => new Date(),
}: CandidatesServiceDeps) {
  /** Best-effort removal of stored bytes; a leftover file is logged, not fatal. */
  async function deleteBytes(storageKey: string, context: object) {
    await storage.delete(storageKey).catch((err: unknown) => {
      logger.warn(
        { ...context, reason: err instanceof Error ? err.name : 'unknown' },
        'Stored file not deleted',
      );
    });
  }

  return {
    async list(
      scope: TenantScope,
      query: ListCandidatesInput,
    ): Promise<{ data: CandidateListItem[]; meta: PaginationMeta }> {
      const { page, pageSize, search } = query;
      const { items, total } = await repository.list(scope, {
        search,
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { data: items.map(toCandidateListItem), meta: { page, pageSize, total } };
    },

    async get(scope: TenantScope, id: string): Promise<Candidate> {
      const row = await repository.findDetail(scope, id);
      if (!row) throw notFound();
      return toCandidate(row, now());
    },

    async create(scope: TenantScope, input: CreateCandidateInput): Promise<Candidate> {
      try {
        return toCandidate(await repository.create(scope, input), now());
      } catch (err) {
        if (isUniqueViolation(err)) throw duplicateEmail();
        throw err;
      }
    },

    async update(scope: TenantScope, id: string, input: UpdateCandidateInput): Promise<Candidate> {
      let row: Awaited<ReturnType<CandidatesRepository['update']>>;
      try {
        row = await repository.update(scope, id, input);
      } catch (err) {
        if (isUniqueViolation(err)) throw duplicateEmail();
        throw err;
      }
      if (!row) throw notFound();
      return toCandidate(row, now());
    },

    /**
     * GDPR-style erase (S11): the candidate, their applications, invites, consent records and
     * resume (row and stored bytes). Transcripts and evaluations (F09/F10) cascade from the
     * application once they exist.
     */
    async erase(scope: TenantScope, id: string): Promise<void> {
      const result = await repository.erase(scope, id);
      if (!result) throw notFound();
      if (result.resumeStorageKey) {
        await deleteBytes(result.resumeStorageKey, { candidateId: id });
      }
      logger.info({ candidateId: id }, 'Candidate erased');
    },

    /**
     * Stores a PDF/DOCX resume and its extracted text (input for personalised questions).
     * Documents without a text layer are kept, with no text.
     */
    async uploadResume(
      actor: AuthenticatedUser,
      scope: TenantScope,
      candidateId: string,
      file: UploadedFile,
    ): Promise<Candidate> {
      if (!(await repository.findDetail(scope, candidateId))) throw notFound();
      const { type, mimeType, text } = await readDocumentUpload(file, {
        maxBytes: RESUME_UPLOAD_MAX_BYTES,
        maxTextLength: RESUME_TEXT_MAX_LENGTH,
        logger,
        logContext: { candidateId },
      });

      const storageKey = `${scope.orgId}/resumes/${randomUUID()}.${type}`;
      await storage.put(storageKey, file.buffer, mimeType);
      let result: Awaited<ReturnType<CandidatesRepository['attachResume']>>;
      try {
        result = await repository.attachResume(
          scope,
          candidateId,
          {
            storageKey,
            originalName: cleanFileName(file.originalName, 'resume'),
            mimeType,
            sizeBytes: file.size,
            createdById: actor.id,
          },
          text || null,
        );
      } catch (err) {
        await storage.delete(storageKey);
        throw err;
      }
      if (!result) {
        await storage.delete(storageKey);
        throw notFound();
      }
      if (result.previous) await deleteBytes(result.previous.storageKey, { candidateId });

      const row = await repository.findDetail(scope, candidateId);
      if (!row) throw notFound();
      return toCandidate(row, now());
    },

    async downloadResume(scope: TenantScope, candidateId: string) {
      const file = await repository.findResumeFile(scope, candidateId);
      if (!file) throw new NotFoundError('This candidate has no resume');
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

export type CandidatesService = ReturnType<typeof createCandidatesService>;
