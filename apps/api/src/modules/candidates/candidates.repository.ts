import type { Prisma } from '../../generated/prisma/client';
import type { PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';
import { inviteSelect } from '../applications/invite-state';

const fileSummarySelect = {
  id: true,
  originalName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
} as const;

const detailInclude = {
  resumeFile: { select: fileSummarySelect },
  applications: {
    orderBy: { createdAt: 'desc' },
    include: {
      job: { select: { id: true, title: true, status: true } },
      invites: { select: inviteSelect, orderBy: { createdAt: 'desc' } },
      consents: { select: { acceptedAt: true }, orderBy: { acceptedAt: 'desc' }, take: 1 },
    },
  },
} as const satisfies Prisma.CandidateInclude;

export interface CandidateFields {
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
}

/** Candidate data access (PII). Every query is tenant-scoped through `scoped(scope, …)`. */
export function createCandidatesRepository(prisma: PrismaClient) {
  function findDetail(scope: TenantScope, id: string) {
    return prisma.candidate.findFirst({ where: scoped(scope, { id }), include: detailInclude });
  }

  return {
    findDetail,

    async list(scope: TenantScope, filter: { search?: string; skip: number; take: number }) {
      const where: Prisma.CandidateWhereInput = scoped(scope, {
        ...(filter.search
          ? {
              OR: [
                { firstName: { contains: filter.search, mode: 'insensitive' } },
                { lastName: { contains: filter.search, mode: 'insensitive' } },
                { email: { contains: filter.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      });
      const [items, total] = await prisma.$transaction([
        prisma.candidate.findMany({
          where,
          include: { _count: { select: { applications: true } } },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          skip: filter.skip,
          take: filter.take,
        }),
        prisma.candidate.count({ where }),
      ]);
      return { items, total };
    },

    /** Duplicate email in the organisation → P2002. */
    create(scope: TenantScope, fields: CandidateFields) {
      return prisma.candidate.create({
        data: { ...fields, orgId: scope.orgId },
        include: detailInclude,
      });
    },

    /** Returns null if the candidate is not in this tenant. Duplicate email → P2002. */
    async update(scope: TenantScope, id: string, fields: Partial<CandidateFields>) {
      const { count } = await prisma.candidate.updateMany({
        where: scoped(scope, { id }),
        data: { ...fields, updatedAt: new Date() },
      });
      return count === 0 ? null : findDetail(scope, id);
    },

    /**
     * Erases the candidate. Applications, invites and consent records cascade in the database;
     * the resume FileAsset row is removed here. Returns the resume's storage key so the caller
     * deletes the bytes, or null if the candidate is not in this tenant.
     */
    async erase(scope: TenantScope, id: string) {
      return prisma.$transaction(async (tx) => {
        const candidate = await tx.candidate.findFirst({
          where: scoped(scope, { id }),
          select: { resumeFile: { select: { id: true, storageKey: true } } },
        });
        if (!candidate) return null;
        await tx.candidate.deleteMany({ where: scoped(scope, { id }) });
        if (candidate.resumeFile) {
          await tx.fileAsset.delete({ where: { id: candidate.resumeFile.id } });
        }
        return { resumeStorageKey: candidate.resumeFile?.storageKey ?? null };
      });
    },

    /**
     * Records an uploaded resume and its extracted text. Returns the previous file (to delete its
     * bytes), or null if the candidate is not in this tenant.
     */
    async attachResume(
      scope: TenantScope,
      candidateId: string,
      file: {
        storageKey: string;
        originalName: string;
        mimeType: string;
        sizeBytes: number;
        createdById: string;
      },
      resumeText: string | null,
    ) {
      return prisma.$transaction(async (tx) => {
        const candidate = await tx.candidate.findFirst({
          where: scoped(scope, { id: candidateId }),
          select: { resumeFile: { select: { id: true, storageKey: true } } },
        });
        if (!candidate) return null;
        // The text is kept on the candidate only, so there is a single copy to erase.
        const asset = await tx.fileAsset.create({
          data: { ...file, orgId: scope.orgId, kind: 'RESUME' },
        });
        await tx.candidate.update({
          where: { id: candidateId },
          data: { resumeFileId: asset.id, resumeText },
        });
        if (candidate.resumeFile) {
          await tx.fileAsset.delete({ where: { id: candidate.resumeFile.id } });
        }
        return { previous: candidate.resumeFile };
      });
    },

    findResumeFile(scope: TenantScope, candidateId: string) {
      return prisma.fileAsset.findFirst({
        where: scoped<Prisma.FileAssetWhereInput>(scope, {
          resumeOf: { is: { id: candidateId } },
          kind: 'RESUME',
        }),
        select: { storageKey: true, originalName: true, mimeType: true },
      });
    },
  };
}

export type CandidatesRepository = ReturnType<typeof createCandidatesRepository>;
export type CandidateDetailRow = NonNullable<
  Awaited<ReturnType<CandidatesRepository['findDetail']>>
>;
export type CandidateListRow = Awaited<ReturnType<CandidatesRepository['list']>>['items'][number];
