import { describe, expect, it, vi } from 'vitest';

import { ConflictError, NotFoundError } from '../../../lib/errors';
import { createMemoryStorage, StorageNotFoundError } from '../../../lib/storage';
import { tenantScope } from '../../../lib/tenant';
import { silentLogger } from '../../../test/helpers';
import { samplePdf } from '../../../test/sample-pdf';
import type { CandidatesRepository } from '../candidates.repository';
import { createCandidatesService } from '../candidates.service';

// The mappers have their own tests; here they only echo the row id so the service's branching
// (not-found, duplicate email, stored-bytes cleanup) is what is being tested.
vi.mock('../candidates.mappers', () => ({
  toCandidate: (row: { id: string }) => ({ id: row.id }),
  toCandidateListItem: (row: { id: string }) => ({ id: row.id }),
}));

const scope = tenantScope('0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d');
const actor = { id: 'user-1', orgId: scope.orgId, role: 'RECRUITER' as const };
const CANDIDATE_ID = 'c0ffee00-0000-4000-8000-000000000001';
const uniqueViolation = Object.assign(new Error('unique'), { code: 'P2002' });
const pdf = () => {
  const buffer = samplePdf(['Jane Doe', 'Backend engineer']);
  return { buffer, size: buffer.length, originalName: 'cv.pdf' };
};

function setup(repo: Partial<CandidatesRepository> = {}) {
  const storage = createMemoryStorage();
  const repository = {
    findDetail: vi.fn(async () => ({ id: CANDIDATE_ID })),
    ...repo,
  } as unknown as CandidatesRepository;
  const service = createCandidatesService({ repository, storage, logger: silentLogger });
  return { service, storage, repository };
}

describe('candidates service', () => {
  it('lists with offset paging', async () => {
    const list = vi.fn(async () => ({ items: [{ id: 'a' }], total: 31 }));
    const { service } = setup({ list } as never);
    const res = await service.list(scope, { page: 3, pageSize: 10, search: 'jane' } as never);
    expect(list).toHaveBeenCalledWith(scope, { search: 'jane', skip: 20, take: 10 });
    expect(res).toEqual({ data: [{ id: 'a' }], meta: { page: 3, pageSize: 10, total: 31 } });
  });

  it('get throws NotFound for a missing or other-tenant candidate', async () => {
    const { service } = setup({ findDetail: vi.fn(async () => null) } as never);
    await expect(service.get(scope, CANDIDATE_ID)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('create maps a duplicate email to Conflict and rethrows anything else', async () => {
    const dup = setup({ create: vi.fn().mockRejectedValue(uniqueViolation) } as never);
    await expect(dup.service.create(scope, {} as never)).rejects.toBeInstanceOf(ConflictError);
    const boom = new Error('db down');
    const other = setup({ create: vi.fn().mockRejectedValue(boom) } as never);
    await expect(other.service.create(scope, {} as never)).rejects.toBe(boom);
  });

  it('update maps duplicate email, missing row and other errors', async () => {
    const dup = setup({ update: vi.fn().mockRejectedValue(uniqueViolation) } as never);
    await expect(dup.service.update(scope, CANDIDATE_ID, {} as never)).rejects.toBeInstanceOf(
      ConflictError,
    );
    const missing = setup({ update: vi.fn(async () => null) } as never);
    await expect(missing.service.update(scope, CANDIDATE_ID, {} as never)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const boom = new Error('db down');
    const other = setup({ update: vi.fn().mockRejectedValue(boom) } as never);
    await expect(other.service.update(scope, CANDIDATE_ID, {} as never)).rejects.toBe(boom);
    const ok = setup({ update: vi.fn(async () => ({ id: CANDIDATE_ID })) } as never);
    await expect(ok.service.update(scope, CANDIDATE_ID, {} as never)).resolves.toEqual({
      id: CANDIDATE_ID,
    });
  });

  it('erase deletes stored resume bytes, and a failed delete is not fatal', async () => {
    const missing = setup({ erase: vi.fn(async () => null) } as never);
    await expect(missing.service.erase(scope, CANDIDATE_ID)).rejects.toBeInstanceOf(NotFoundError);

    const { service, storage } = setup({
      erase: vi.fn(async () => ({ resumeStorageKey: `${scope.orgId}/resumes/x.pdf` })),
    } as never);
    const del = vi.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('disk'));
    await expect(service.erase(scope, CANDIDATE_ID)).resolves.toBeUndefined();
    expect(del).toHaveBeenCalledWith(`${scope.orgId}/resumes/x.pdf`);
  });

  it('uploadResume rejects an unknown candidate before storing anything', async () => {
    const { service, storage } = setup({ findDetail: vi.fn(async () => null) } as never);
    const put = vi.spyOn(storage, 'put');
    await expect(
      service.uploadResume(actor as never, scope, CANDIDATE_ID, pdf() as never),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(put).not.toHaveBeenCalled();
  });

  it('uploadResume removes the new bytes when the database write fails or finds no candidate', async () => {
    const boom = new Error('db down');
    const failing = setup({ attachResume: vi.fn().mockRejectedValue(boom) } as never);
    const delA = vi.spyOn(failing.storage, 'delete');
    await expect(
      failing.service.uploadResume(actor as never, scope, CANDIDATE_ID, pdf() as never),
    ).rejects.toBe(boom);
    expect(delA).toHaveBeenCalledTimes(1);

    const gone = setup({ attachResume: vi.fn(async () => null) } as never);
    const delB = vi.spyOn(gone.storage, 'delete');
    await expect(
      gone.service.uploadResume(actor as never, scope, CANDIDATE_ID, pdf() as never),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(delB).toHaveBeenCalledTimes(1);
  });

  it('uploadResume replaces the previous resume bytes', async () => {
    const attachResume = vi.fn(async () => ({
      previous: { storageKey: `${scope.orgId}/resumes/old.pdf` },
    }));
    const { service, storage } = setup({ attachResume } as never);
    const del = vi.spyOn(storage, 'delete');
    await expect(
      service.uploadResume(actor as never, scope, CANDIDATE_ID, pdf() as never),
    ).resolves.toEqual({ id: CANDIDATE_ID });
    expect(del).toHaveBeenCalledWith(`${scope.orgId}/resumes/old.pdf`);
    const [, , file, text] = attachResume.mock.calls[0] as unknown as [
      unknown,
      unknown,
      { storageKey: string; createdById: string },
      string | null,
    ];
    expect(file.storageKey).toMatch(new RegExp(`^${scope.orgId}/resumes/[0-9a-f-]{36}\\.pdf$`));
    expect(file.createdById).toBe(actor.id);
    expect(text).toContain('Backend engineer');
  });

  it('downloadResume: no resume, bytes gone, and other storage errors', async () => {
    const none = setup({ findResumeFile: vi.fn(async () => null) } as never);
    await expect(none.service.downloadResume(scope, CANDIDATE_ID)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    const file = {
      storageKey: `${scope.orgId}/resumes/a.pdf`,
      mimeType: 'application/pdf',
      originalName: 'cv.pdf',
    };
    const gone = setup({ findResumeFile: vi.fn(async () => file) } as never);
    vi.spyOn(gone.storage, 'get').mockRejectedValueOnce(new StorageNotFoundError());
    await expect(gone.service.downloadResume(scope, CANDIDATE_ID)).rejects.toThrow(
      'The file is no longer available',
    );

    const boom = new Error('disk');
    const broken = setup({ findResumeFile: vi.fn(async () => file) } as never);
    vi.spyOn(broken.storage, 'get').mockRejectedValueOnce(boom);
    await expect(broken.service.downloadResume(scope, CANDIDATE_ID)).rejects.toBe(boom);

    const ok = setup({ findResumeFile: vi.fn(async () => file) } as never);
    await ok.storage.put(file.storageKey, Buffer.from('%PDF'), file.mimeType);
    await expect(ok.service.downloadResume(scope, CANDIDATE_ID)).resolves.toMatchObject({
      mimeType: 'application/pdf',
      originalName: 'cv.pdf',
    });
  });
});
