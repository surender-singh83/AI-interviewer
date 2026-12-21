import { describe, expect, it, vi } from 'vitest';

import { createMemoryStorage } from '../../../lib/storage';
import { tenantScope } from '../../../lib/tenant';
import { silentLogger } from '../../../test/helpers';
import { samplePdf } from '../../../test/sample-pdf';
import type { JobDetailRow, JobsRepository } from '../jobs.repository';
import { createJobsService } from '../jobs.service';

const NOW = new Date('2026-03-01T12:00:00.000Z');
const scope = tenantScope('0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d');
const actor = { id: 'user-1', orgId: scope.orgId, role: 'RECRUITER' as const };

function row(overrides: Partial<JobDetailRow> = {}): JobDetailRow {
  return {
    id: 'job-1',
    orgId: scope.orgId,
    createdById: actor.id,
    title: 'Backend Engineer',
    department: null,
    location: null,
    employmentType: 'FULL_TIME',
    seniority: 'SENIOR',
    descriptionText: 'Build APIs',
    status: 'DRAFT',
    jdFileId: null,
    createdAt: NOW,
    updatedAt: NOW,
    skills: [
      {
        id: 's1',
        jobId: 'job-1',
        name: 'TS',
        category: 'TECHNICAL',
        weight: 3,
        mustHave: false,
        position: 0,
      },
    ],
    settings: null,
    jdFile: null,
    createdBy: { id: actor.id, name: 'Rae Recruiter' },
    ...overrides,
  } as JobDetailRow;
}

function setup(repo: Partial<Record<keyof JobsRepository, unknown>>) {
  const storage = createMemoryStorage();
  const service = createJobsService({
    repository: {
      findDetail: vi.fn().mockResolvedValue(row()),
      ...repo,
    } as unknown as JobsRepository,
    storage,
    logger: silentLogger,
    llm: { generateStructured: vi.fn() },
  });
  return { service, storage };
}

describe('jobsService.changeStatus', () => {
  it('reports a concurrent status change instead of overwriting it', async () => {
    const { service } = setup({ setStatus: vi.fn().mockResolvedValue(false) });
    await expect(service.changeStatus(scope, 'job-1', 'OPEN')).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('changed by someone else'),
    });
  });

  it('404s for jobs outside the tenant', async () => {
    const { service } = setup({ findDetail: vi.fn().mockResolvedValue(null) });
    await expect(service.changeStatus(scope, 'x', 'OPEN')).rejects.toMatchObject({ status: 404 });
  });
});

describe('jobsService.get', () => {
  it('falls back to default interview settings for jobs without a settings row', async () => {
    const { service } = setup({});
    const job = await service.get(scope, 'job-1');
    expect(job.settings).toEqual({
      durationMinutes: 30,
      maxQuestions: 8,
      language: 'en',
      difficulty: 'MEDIUM',
      allowFollowUps: true,
    });
  });
});

describe('jobsService.uploadJobDescription', () => {
  const pdf = samplePdf(['Hello']);

  it('stores the bytes under a tenant-prefixed key and keeps a clean file name', async () => {
    const attachJdFile = vi.fn().mockResolvedValue({ previous: null });
    const { service, storage } = setup({ attachJdFile });

    await service.uploadJobDescription(actor, scope, 'job-1', {
      buffer: pdf,
      originalName: 'C:\\Users\\me\\Desktop\\Role\u0007 JD.pdf',
      size: pdf.length,
    });

    const [key] = [...storage.files.keys()];
    expect(key).toMatch(new RegExp(`^${scope.orgId}/job-descriptions/.+\\.pdf$`));
    expect(attachJdFile.mock.calls[0]![2]).toMatchObject({
      originalName: 'Role JD.pdf',
      extractedText: 'Hello',
      mimeType: 'application/pdf',
      createdById: actor.id,
    });
  });

  it('removes the stored bytes when the database write fails', async () => {
    const { service, storage } = setup({
      attachJdFile: vi.fn().mockRejectedValue(new Error('db down')),
    });

    await expect(
      service.uploadJobDescription(actor, scope, 'job-1', {
        buffer: pdf,
        originalName: 'jd.pdf',
        size: pdf.length,
      }),
    ).rejects.toThrow('db down');
    expect(storage.files.size).toBe(0);
  });

  it('deletes the previous file’s bytes after a replacement', async () => {
    const { service, storage } = setup({
      attachJdFile: vi
        .fn()
        .mockResolvedValue({ previous: { id: 'f0', storageKey: 'org/old.pdf' } }),
    });
    await storage.put('org/old.pdf', Buffer.from('old'), 'application/pdf');

    await service.uploadJobDescription(actor, scope, 'job-1', {
      buffer: pdf,
      originalName: 'jd.pdf',
      size: pdf.length,
    });

    expect(storage.files.has('org/old.pdf')).toBe(false);
  });

  it('rejects a PDF with no extractable text (e.g. a scan)', async () => {
    const { service, storage } = setup({ attachJdFile: vi.fn() });
    const empty = samplePdf([]);

    await expect(
      service.uploadJobDescription(actor, scope, 'job-1', {
        buffer: empty,
        originalName: 'scan.pdf',
        size: empty.length,
      }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('No text found') });
    expect(storage.files.size).toBe(0);
  });

  it('refuses uploads to archived jobs', async () => {
    const { service } = setup({
      findDetail: vi.fn().mockResolvedValue(row({ status: 'ARCHIVED' })),
    });
    await expect(
      service.uploadJobDescription(actor, scope, 'job-1', {
        buffer: pdf,
        originalName: 'jd.pdf',
        size: pdf.length,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
