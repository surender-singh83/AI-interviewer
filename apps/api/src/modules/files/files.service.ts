import { NotFoundError } from '../../lib/errors';
import type { FileUrlSigner } from '../../lib/signed-url';
import { StorageNotFoundError, type StorageService } from '../../lib/storage';
import { tenantScope, type TenantScope } from '../../lib/tenant';

import type { FilesRepository } from './files.repository';

/** Signed links live long enough to start a download, no longer. */
export const FILE_LINK_TTL_SECONDS = 300;

export function createFilesService(deps: {
  repository: FilesRepository;
  storage: StorageService;
  signer: FileUrlSigner;
}) {
  const { repository, storage, signer } = deps;
  const gone = () => new NotFoundError('This link is invalid or has expired');

  return {
    /** A 5-minute link to the candidate's resume (F12-S6). */
    async resumeLink(scope: TenantScope, candidateId: string) {
      const found = await repository.findResumeFileId(scope, candidateId);
      if (!found) throw new NotFoundError('Candidate not found');
      if (!found.resumeFileId) throw new NotFoundError('This candidate has no resume');
      const { token, expiresAt } = signer.sign(
        { fileId: found.resumeFileId, orgId: scope.orgId },
        FILE_LINK_TTL_SECONDS,
      );
      return { path: `/api/v1/files/${token}`, expiresAt: expiresAt.toISOString() };
    },

    /** The file a valid token names; 404 for anything else (no hint whether it ever existed). */
    async download(token: string) {
      const claims = signer.verify(token);
      if (!claims) throw gone();
      const file = await repository.findFile(tenantScope(claims.orgId), claims.fileId);
      if (!file) throw gone();
      try {
        const data = await storage.get(file.storageKey);
        return { data, mimeType: file.mimeType, originalName: file.originalName };
      } catch (err) {
        if (err instanceof StorageNotFoundError) throw gone();
        throw err;
      }
    },
  };
}

export type FilesService = ReturnType<typeof createFilesService>;
