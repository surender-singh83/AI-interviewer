import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createFileUrlSigner } from '../../../lib/signed-url';
import { loginAgent } from '../../../test/auth-helpers';
import { createCandidate, createOrgWithTeam } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { samplePdf } from '../../../test/sample-pdf';

// F12-S6 signed file links and S7 upload hardening, through the real upload route.

const ctx = setupIntegration();

async function withResume() {
  const t = await createOrgWithTeam(ctx.prisma);
  const recruiterAgent = await loginAgent(ctx.app, t.recruiter.email);
  const candidate = await createCandidate(ctx.prisma, { orgId: t.org.id });
  await recruiterAgent
    .post(`/api/v1/candidates/${candidate.id}/resume`)
    .attach('file', samplePdf(['Jane Doe', 'Five years of TypeScript']), 'cv.pdf')
    .expect(200);
  return { ...t, recruiterAgent, candidate };
}

describe('signed file links (S6)', () => {
  it('gives a short-lived link that downloads the file without a session', async () => {
    const f = await withResume();
    const res = await f.recruiterAgent
      .get(`/api/v1/candidates/${f.candidate.id}/resume/link`)
      .expect(200);
    expect(res.body.path).toMatch(/^\/api\/v1\/files\/[\w-]+\.[\w-]+$/);
    const ttl = new Date(res.body.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(300_000);

    const file = await request(ctx.app).get(res.body.path).expect(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect(file.headers['referrer-policy']).toBe('no-referrer');
    expect(file.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const audit = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { orgId: f.org.id, action: 'RESUME_DOWNLOADED' },
    });
    expect(audit).toMatchObject({ resourceId: f.candidate.id, metadata: { via: 'signed-link' } });
  });

  it('refuses tampered, expired, malformed and foreign links with 404', async () => {
    const f = await withResume();
    const res = await f.recruiterAgent
      .get(`/api/v1/candidates/${f.candidate.id}/resume/link`)
      .expect(200);
    const token = (res.body.path as string).split('/').pop()!;
    const [payload, sig] = token.split('.');
    const tampered = `${payload}.${sig!.slice(0, -2)}${sig!.endsWith('A') ? 'BB' : 'AA'}`;
    await request(ctx.app).get(`/api/v1/files/${tampered}`).expect(404);
    await request(ctx.app).get('/api/v1/files/not-a-token').expect(400);

    // Correctly signed but expired.
    const file = await ctx.prisma.fileAsset.findFirstOrThrow({ where: { orgId: f.org.id } });
    const past = createFileUrlSigner(ctx.config.auth.jwtAccessSecret, () => Date.now() - 600_000);
    const expired = past.sign({ fileId: file.id, orgId: f.org.id }, 300).token;
    await request(ctx.app).get(`/api/v1/files/${expired}`).expect(404);

    // Signed with the right key for the wrong organisation: no file there.
    const signer = createFileUrlSigner(ctx.config.auth.jwtAccessSecret);
    const other = await createOrgWithTeam(ctx.prisma);
    const foreign = signer.sign({ fileId: file.id, orgId: other.org.id }, 300).token;
    await request(ctx.app).get(`/api/v1/files/${foreign}`).expect(404);

    // A different secret.
    const wrongKey = createFileUrlSigner('another-secret-another-secret-123').sign(
      { fileId: file.id, orgId: f.org.id },
      300,
    ).token;
    await request(ctx.app).get(`/api/v1/files/${wrongKey}`).expect(404);
  });

  it('only ADMIN/RECRUITER of the same organisation get links; stored objects are never served directly', async () => {
    const f = await withResume();
    const viewer = await loginAgent(ctx.app, f.viewer.email);
    await viewer.get(`/api/v1/candidates/${f.candidate.id}/resume/link`).expect(403);
    const other = await createOrgWithTeam(ctx.prisma);
    const otherRecruiter = await loginAgent(ctx.app, other.recruiter.email);
    await otherRecruiter.get(`/api/v1/candidates/${f.candidate.id}/resume/link`).expect(404);
    const noResume = await createCandidate(ctx.prisma, { orgId: f.org.id });
    await f.recruiterAgent.get(`/api/v1/candidates/${noResume.id}/resume/link`).expect(404);

    const [key] = [...ctx.storage.files.keys()];
    for (const path of [`/${key}`, `/storage/${key}`, `/api/v1/${key}`, `/api/v1/files/${key}`]) {
      const res = await request(ctx.app).get(path);
      expect([400, 404]).toContain(res.status);
    }
  });
});

describe('upload hardening (S7)', () => {
  const upload = async (data: Buffer, name: string) => {
    const t = await createOrgWithTeam(ctx.prisma);
    const agent = await loginAgent(ctx.app, t.recruiter.email);
    const candidate = await createCandidate(ctx.prisma, { orgId: t.org.id });
    return agent.post(`/api/v1/candidates/${candidate.id}/resume`).attach('file', data, name);
  };

  it('rejects a Windows executable renamed to .pdf (checked by its bytes, not its name)', async () => {
    const exe = Buffer.concat([
      Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'),
      Buffer.alloc(512),
    ]);
    const res = await upload(exe, 'cv.pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/PDF or Word/);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('rejects the EICAR test file and PDFs that run JavaScript', async () => {
    const eicar = Buffer.concat([
      samplePdf(['CV']),
      Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'),
    ]);
    const a = await upload(eicar, 'cv.pdf');
    expect(a.status).toBe(400);
    expect(a.body.error.message).toMatch(/security scan/);

    const js = Buffer.concat([
      samplePdf(['CV']),
      Buffer.from('\n1 0 obj << /S /JavaScript /JS (app.alert(1)) >>\n'),
    ]);
    const b = await upload(js, 'cv.pdf');
    expect(b.status).toBe(400);
    expect(ctx.storage.files.size).toBe(0);
  });
});
