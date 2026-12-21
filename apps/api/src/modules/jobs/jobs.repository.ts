import type { JobInterviewSettings, JobSkillInput, JobStatus } from '@aiinterviewer/shared';

import type { Prisma } from '../../generated/prisma/client';
import type { PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';

const detailInclude = {
  skills: { orderBy: { position: 'asc' } },
  settings: true,
  jdFile: {
    select: { id: true, originalName: true, mimeType: true, sizeBytes: true, createdAt: true },
  },
  createdBy: { select: { id: true, name: true } },
} as const satisfies Prisma.JobInclude;

export interface JobFields {
  title?: string;
  department?: string | null;
  location?: string | null;
  employmentType?: Prisma.JobCreateInput['employmentType'];
  seniority?: Prisma.JobCreateInput['seniority'];
  descriptionText?: string;
}

function skillRows(skills: JobSkillInput[]) {
  return skills.map((s, position) => ({
    name: s.name,
    category: s.category,
    weight: s.weight,
    mustHave: s.mustHave,
    position,
  }));
}

/** Job data access. Every query is tenant-scoped through `scoped(scope, …)`. */
export function createJobsRepository(prisma: PrismaClient) {
  function findDetail(scope: TenantScope, id: string) {
    return prisma.job.findFirst({ where: scoped(scope, { id }), include: detailInclude });
  }

  return {
    findDetail,

    async list(
      scope: TenantScope,
      filter: { status?: JobStatus; search?: string; skip: number; take: number },
    ) {
      const where: Prisma.JobWhereInput = scoped(scope, {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.search
          ? {
              OR: [
                { title: { contains: filter.search, mode: 'insensitive' } },
                { department: { contains: filter.search, mode: 'insensitive' } },
                { location: { contains: filter.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      });
      const [items, total] = await prisma.$transaction([
        prisma.job.findMany({
          where,
          include: { _count: { select: { skills: true } } },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          skip: filter.skip,
          take: filter.take,
        }),
        prisma.job.count({ where }),
      ]);
      return { items, total };
    },

    create(
      scope: TenantScope,
      input: {
        fields: Required<Omit<JobFields, 'descriptionText'>> & { descriptionText: string };
        skills: JobSkillInput[];
        settings: JobInterviewSettings;
        createdById: string;
      },
    ) {
      return prisma.job.create({
        data: {
          ...input.fields,
          orgId: scope.orgId,
          createdById: input.createdById,
          skills: { create: skillRows(input.skills) },
          settings: { create: input.settings },
        },
        include: detailInclude,
      });
    },

    /** Updates fields and/or settings. Returns null if the job is not in this tenant. */
    async update(
      scope: TenantScope,
      id: string,
      fields: JobFields,
      settings?: Partial<JobInterviewSettings>,
    ) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.job.updateMany({
          where: scoped(scope, { id }),
          // An empty data object would not bump updatedAt; settings-only edits still count.
          data: { ...fields, updatedAt: new Date() },
        });
        if (count === 0) return null;
        if (settings && Object.keys(settings).length > 0) {
          await tx.jobInterviewSettings.upsert({
            where: { jobId: id },
            update: settings,
            create: { jobId: id, ...settings },
          });
        }
        return tx.job.findFirst({ where: scoped(scope, { id }), include: detailInclude });
      });
    },

    /**
     * Moves `from` → `to` only if the job is still in `from` (guards against concurrent changes).
     * Returns false when nothing matched.
     */
    async setStatus(scope: TenantScope, id: string, from: JobStatus, to: JobStatus) {
      const { count } = await prisma.job.updateMany({
        where: scoped(scope, { id, status: from }),
        data: { status: to },
      });
      return count > 0;
    },

    /** Replaces the whole skills list in one transaction. Returns false if the job is not in this tenant. */
    async replaceSkills(scope: TenantScope, id: string, skills: JobSkillInput[]) {
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.job.updateMany({
          where: scoped(scope, { id }),
          data: { updatedAt: new Date() },
        });
        if (count === 0) return false;
        await tx.jobSkill.deleteMany({ where: { jobId: id } });
        await tx.jobSkill.createMany({
          data: skillRows(skills).map((row) => ({ ...row, jobId: id })),
        });
        return true;
      });
    },

    /**
     * Records an uploaded JD: creates the FileAsset, points the job at it and replaces the job
     * description with the extracted text. Returns the previous file (to delete its bytes), or
     * null if the job is not in this tenant.
     */
    async attachJdFile(
      scope: TenantScope,
      jobId: string,
      file: {
        storageKey: string;
        originalName: string;
        mimeType: string;
        sizeBytes: number;
        extractedText: string;
        createdById: string;
      },
    ) {
      return prisma.$transaction(async (tx) => {
        const job = await tx.job.findFirst({
          where: scoped(scope, { id: jobId }),
          select: { jdFile: { select: { id: true, storageKey: true } } },
        });
        if (!job) return null;
        const asset = await tx.fileAsset.create({
          data: { ...file, orgId: scope.orgId, kind: 'JOB_DESCRIPTION' },
        });
        await tx.job.update({
          where: { id: jobId },
          data: { jdFileId: asset.id, descriptionText: file.extractedText },
        });
        if (job.jdFile) await tx.fileAsset.delete({ where: { id: job.jdFile.id } });
        return { previous: job.jdFile };
      });
    },

    findJdFile(scope: TenantScope, jobId: string) {
      return prisma.fileAsset.findFirst({
        where: scoped<Prisma.FileAssetWhereInput>(scope, {
          jobJd: { is: { id: jobId } },
          kind: 'JOB_DESCRIPTION',
        }),
        select: { storageKey: true, originalName: true, mimeType: true },
      });
    },
  };
}

export type JobsRepository = ReturnType<typeof createJobsRepository>;
export type JobDetailRow = NonNullable<Awaited<ReturnType<JobsRepository['findDetail']>>>;
export type JobListRow = Awaited<ReturnType<JobsRepository['list']>>['items'][number];
