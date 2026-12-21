import type { PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';

export function createFilesRepository(prisma: PrismaClient) {
  return {
    findFile(scope: TenantScope, id: string) {
      return prisma.fileAsset.findFirst({
        where: scoped(scope, { id }),
        select: { id: true, storageKey: true, mimeType: true, originalName: true },
      });
    },

    /** The candidate's resume FileAsset id, or null (no candidate in this tenant, or no resume). */
    async findResumeFileId(scope: TenantScope, candidateId: string) {
      const candidate = await prisma.candidate.findFirst({
        where: scoped(scope, { id: candidateId }),
        select: { resumeFileId: true },
      });
      return candidate ? { resumeFileId: candidate.resumeFileId } : null;
    },
  };
}

export type FilesRepository = ReturnType<typeof createFilesRepository>;
