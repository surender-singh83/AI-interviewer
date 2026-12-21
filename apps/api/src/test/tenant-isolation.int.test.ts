import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Test } from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { describe, expect, it } from 'vitest';

import { loginAgent } from './auth-helpers';
import { createOrgWithTeam } from './factories';
import { setupIntegration } from './integration/setup';
import { addCandidate, resultsJob } from './report-helpers';
import { samplePdf } from './sample-pdf';

// F12-S9 — tenant isolation across every module. An admin of organisation B calls every
// id-bearing staff route with organisation A's ids: each must answer 404 (400 where the request
// is rejected before any lookup), never 2xx, and nothing in A may change. B's lists must not
// contain A's records. The last test fails when a route is added without a row here.

const ctx = setupIntegration();

type Fixture = Awaited<ReturnType<typeof orgA>>;

async function orgA() {
  const f = await resultsJob(ctx);
  const c = await addCandidate(ctx, f, {
    firstName: 'Jane',
    lastName: 'Doe',
    email: 'jane.doe@example.com',
    scores: { pg: 4, node: 3, comms: 4 },
  });
  await f.recruiterAgent
    .post(`/api/v1/candidates/${c.candidate.id}/resume`)
    .attach('file', samplePdf(['Jane Doe']), 'cv.pdf')
    .expect(200);
  const admin = await loginAgent(ctx.app, f.admin.email);
  const invite = await admin
    .post('/api/v1/org/invites')
    .send({ email: 'new.hire@example.com', role: 'VIEWER' })
    .expect(201);
  const evaluation = await ctx.prisma.evaluation.findFirstOrThrow({
    where: { applicationId: c.application.id },
    include: { skillScores: true },
  });
  return {
    ...f,
    candidateId: c.candidate.id,
    appId: c.application.id,
    skillScoreId: evaluation.skillScores[0]!.id,
    inviteId: invite.body.id as string,
  };
}

interface Probe {
  /** `<routes file> <method> <local path>`, as declared in the module's router. */
  route: string;
  call: (agent: TestAgent<Test>, a: Fixture) => Test;
  /** Body validation may run before the lookup: then 400 is acceptable too. */
  allow400?: boolean;
}

const pdf = () => samplePdf(['A job description']);
const RANDOM = '00000000-0000-4000-8000-000000000001';

const PROBES: Probe[] = [
  // Candidates (F06) and privacy (F12)
  {
    route: 'candidates.routes.ts get /:id',
    call: (g, a) => g.get(`/api/v1/candidates/${a.candidateId}`),
  },
  {
    route: 'candidates.routes.ts patch /:id',
    call: (g, a) => g.patch(`/api/v1/candidates/${a.candidateId}`).send({ phone: '+1 555 0101' }),
  },
  {
    route: 'candidates.routes.ts delete /:id',
    call: (g, a) => g.delete(`/api/v1/candidates/${a.candidateId}`),
  },
  {
    route: 'candidates.routes.ts post /:id/resume',
    call: (g, a) =>
      g.post(`/api/v1/candidates/${a.candidateId}/resume`).attach('file', pdf(), 'cv.pdf'),
  },
  {
    route: 'candidates.routes.ts get /:id/resume',
    call: (g, a) => g.get(`/api/v1/candidates/${a.candidateId}/resume`),
  },
  {
    route: 'files.routes.ts get /',
    call: (g, a) => g.get(`/api/v1/candidates/${a.candidateId}/resume/link`),
  },
  {
    route: 'privacy.routes.ts get /candidates/:id/export',
    call: (g, a) => g.get(`/api/v1/candidates/${a.candidateId}/export`),
  },
  {
    route: 'privacy.routes.ts get /score-distribution',
    call: (g, a) => g.get(`/api/v1/insights/score-distribution?jobId=${a.job.id}`),
  },
  // Jobs (F05)
  { route: 'jobs.routes.ts get /:id', call: (g, a) => g.get(`/api/v1/jobs/${a.job.id}`) },
  {
    route: 'jobs.routes.ts patch /:id',
    call: (g, a) => g.patch(`/api/v1/jobs/${a.job.id}`).send({ title: 'Hijacked' }),
  },
  {
    route: 'jobs.routes.ts post /:id/status',
    call: (g, a) => g.post(`/api/v1/jobs/${a.job.id}/status`).send({ status: 'CLOSED' }),
  },
  {
    route: 'jobs.routes.ts put /:id/skills',
    call: (g, a) =>
      g
        .put(`/api/v1/jobs/${a.job.id}/skills`)
        .send({ skills: [{ name: 'Go', category: 'TECHNICAL', weight: 3 }] }),
  },
  {
    route: 'jobs.routes.ts post /:id/jd-upload',
    call: (g, a) => g.post(`/api/v1/jobs/${a.job.id}/jd-upload`).attach('file', pdf(), 'jd.pdf'),
  },
  {
    route: 'jobs.routes.ts get /:id/jd-file',
    call: (g, a) => g.get(`/api/v1/jobs/${a.job.id}/jd-file`),
  },
  {
    route: 'jobs.routes.ts post /:id/extract-skills',
    call: (g, a) => g.post(`/api/v1/jobs/${a.job.id}/extract-skills`),
  },
  // Pipeline (F06)
  {
    route: 'applications.routes.ts get /applications',
    call: (g, a) => g.get(`/api/v1/jobs/${a.job.id}/applications`),
  },
  {
    route: 'applications.routes.ts post /applications',
    call: (g, a) =>
      g.post(`/api/v1/jobs/${a.job.id}/applications`).send({ candidateId: a.candidateId }),
  },
  {
    route: 'applications.routes.ts post /candidates/import',
    call: (g, a) =>
      g
        .post(`/api/v1/jobs/${a.job.id}/candidates/import`)
        .attach(
          'file',
          Buffer.from('firstName,lastName,email\nAl,Bo,al.bo@example.com\n'),
          'c.csv',
        ),
    allow400: true,
  },
  {
    route: 'applications.routes.ts post /:id/status',
    call: (g, a) => g.post(`/api/v1/applications/${a.appId}/status`).send({ status: 'REJECTED' }),
  },
  {
    route: 'applications.routes.ts post /:id/invite',
    call: (g, a) => g.post(`/api/v1/applications/${a.appId}/invite`),
  },
  {
    route: 'applications.routes.ts post /:id/invite/revoke',
    call: (g, a) => g.post(`/api/v1/applications/${a.appId}/invite/revoke`),
  },
  // Templates (F08)
  {
    route: 'templates.routes.ts get /',
    call: (g, a) => g.get(`/api/v1/jobs/${a.job.id}/templates`),
  },
  {
    route: 'templates.routes.ts post /generate',
    call: (g, a) => g.post(`/api/v1/jobs/${a.job.id}/templates/generate`).send({}),
    allow400: true,
  },
  {
    route: 'templates.routes.ts get /:id',
    call: (g, a) => g.get(`/api/v1/templates/${a.template.id}`),
  },
  {
    route: 'templates.routes.ts get /:id/status',
    call: (g, a) => g.get(`/api/v1/templates/${a.template.id}/status`),
  },
  {
    route: 'templates.routes.ts patch /:id',
    call: (g, a) => g.patch(`/api/v1/templates/${a.template.id}`).send({ rubric: [] }),
    allow400: true,
  },
  {
    route: 'templates.routes.ts post /:id/questions/:questionId/regenerate',
    call: (g, a) =>
      g.post(`/api/v1/templates/${a.template.id}/questions/${RANDOM}/regenerate`).send({}),
    allow400: true,
  },
  {
    route: 'templates.routes.ts post /:id/approve',
    call: (g, a) => g.post(`/api/v1/templates/${a.template.id}/approve`),
  },
  {
    route: 'templates.routes.ts post /:id/drafts',
    call: (g, a) => g.post(`/api/v1/templates/${a.template.id}/drafts`),
  },
  // Evaluations (F10)
  {
    route: 'evaluations.routes.ts get /',
    call: (g, a) => g.get(`/api/v1/applications/${a.appId}/evaluation`),
  },
  {
    route: 'evaluations.routes.ts post /rerun',
    call: (g, a) => g.post(`/api/v1/applications/${a.appId}/evaluation/rerun`),
  },
  {
    route: 'evaluations.routes.ts post /:id/override',
    call: (g, a) =>
      g
        .post(`/api/v1/skill-scores/${a.skillScoreId}/override`)
        .send({ score: 1, reason: 'Cross-tenant override attempt' }),
  },
  // Reports and reviews (F11)
  {
    route: 'reports.routes.ts get /results',
    call: (g, a) => g.get(`/api/v1/jobs/${a.job.id}/results`),
  },
  {
    route: 'reports.routes.ts get /report',
    call: (g, a) => g.get(`/api/v1/applications/${a.appId}/report`),
  },
  {
    route: 'reports.routes.ts get /report.pdf',
    call: (g, a) => g.get(`/api/v1/applications/${a.appId}/report.pdf`),
  },
  {
    route: 'reviews.routes.ts post /decision',
    call: (g, a) => g.post(`/api/v1/applications/${a.appId}/decision`).send({ decision: 'REJECT' }),
  },
  {
    route: 'reviews.routes.ts get /notes',
    call: (g, a) => g.get(`/api/v1/applications/${a.appId}/notes`),
  },
  {
    route: 'reviews.routes.ts post /notes',
    call: (g, a) =>
      g.post(`/api/v1/applications/${a.appId}/notes`).send({ body: 'Cross-tenant note' }),
  },
  // Organisation admin (F04)
  {
    route: 'org.routes.ts patch /users/:id',
    call: (g, a) => g.patch(`/api/v1/org/users/${a.recruiter.id}`).send({ status: 'DEACTIVATED' }),
  },
  {
    route: 'org.routes.ts delete /invites/:id',
    call: (g, a) => g.delete(`/api/v1/org/invites/${a.inviteId}`),
  },
];

/** Routes with no tenant id in the path: lists scoped to the caller, auth, candidate-facing. */
const NOT_ID_SCOPED = new Set([
  ...['signup', 'login', 'refresh', 'logout', 'forgot-password', 'reset-password'].map(
    (p) => `auth.routes.ts post /${p}`,
  ),
  'auth.routes.ts get /me',
  // Candidate-facing: the invite token / candidate session cookie is the credential (F06, F09).
  'candidate-access.routes.ts get /invites/:token',
  'candidate-access.routes.ts post /invites/:token/consent',
  'candidate-access.routes.ts get /',
  ...['start', 'messages', 'heartbeat', 'end', 'events'].map(
    (p) => `sessions.routes.ts post /${p}`,
  ),
  'sessions.routes.ts get /stream',
  // Signed link: bound to one organisation's file (files.api.int.test.ts).
  'files.routes.ts get /:token',
  // Lists and creates, always within the caller's organisation (checked by the list test below).
  'candidates.routes.ts get /',
  'candidates.routes.ts post /',
  'jobs.routes.ts get /',
  'jobs.routes.ts post /',
  'org.routes.ts get /users',
  'org.routes.ts get /invites',
  'org.routes.ts post /invites',
  'org.routes.ts post /invites/accept',
  'reports.routes.ts get /summary',
  'reports.routes.ts get /review-queue',
  'llm.routes.ts get /usage',
  'privacy.routes.ts get /',
  'privacy.routes.ts patch /',
  // Infrastructure.
  'health.routes.ts get /live',
  'health.routes.ts get /ready',
  'ping.routes.ts get /ping',
  'ping.routes.ts post /ping/echo',
  'docs.routes.ts get /openapi.json',
]);

describe('tenant isolation (F12-S9)', () => {
  it('refuses every id-bearing route on another organisation’s records and changes nothing', async () => {
    const a = await orgA();
    const b = await createOrgWithTeam(ctx.prisma);
    const bAdmin = await loginAgent(ctx.app, b.admin.email);
    const before = await snapshot(a);

    const failures: string[] = [];
    for (const probe of PROBES) {
      const res = await probe.call(bAdmin, a);
      const ok = res.status === 404 || (probe.allow400 && res.status === 400);
      if (!ok) failures.push(`${probe.route} → ${res.status}`);
    }
    expect(failures).toEqual([]);
    expect(await snapshot(a)).toEqual(before);
  });

  it('never lists another organisation’s records', async () => {
    const a = await orgA();
    const b = await createOrgWithTeam(ctx.prisma);
    const bAdmin = await loginAgent(ctx.app, b.admin.email);
    const ids = [
      a.candidateId,
      a.appId,
      a.job.id,
      a.template.id,
      a.recruiter.id,
      a.inviteId,
      a.org.id,
    ];
    for (const path of [
      '/api/v1/candidates',
      '/api/v1/jobs',
      '/api/v1/org/users',
      '/api/v1/org/invites',
      '/api/v1/dashboard/summary',
      '/api/v1/dashboard/review-queue',
      '/api/v1/audit-logs',
      '/api/v1/insights/score-distribution',
      '/api/v1/org/settings',
      '/api/v1/llm/usage',
    ]) {
      const res = await bAdmin.get(path).expect(200);
      const text = JSON.stringify(res.body);
      for (const id of ids) expect(text, `${path} leaks ${id}`).not.toContain(id);
      expect(text).not.toContain('jane.doe@example.com');
    }
  });

  it('covers every route declared in the modules (add new routes to PROBES or NOT_ID_SCOPED)', () => {
    const modules = join(__dirname, '..', 'modules');
    const declared: string[] = [];
    for (const dir of readdirSync(modules)) {
      for (const file of readdirSync(join(modules, dir)).filter((f) => f.endsWith('.routes.ts'))) {
        const source = readFileSync(join(modules, dir, file), 'utf8');
        for (const m of source.matchAll(/router\.(get|post|patch|put|delete)\(\s*'([^']*)'/g)) {
          declared.push(`${file} ${m[1]} ${m[2]}`);
        }
      }
    }
    const covered = new Set([
      ...PROBES.map((p) => p.route),
      ...NOT_ID_SCOPED,
      'privacy.routes.ts get /candidates/:id/export',
    ]);
    // privacy.routes.ts declares three `get /` routes (audit logs, settings, export); they are
    // listed once each above by their mount.
    expect([...new Set(declared)].filter((r) => !covered.has(r))).toEqual([]);
  });
});

async function snapshot(a: Fixture) {
  const [
    candidate,
    job,
    application,
    template,
    recruiter,
    invite,
    decisions,
    notes,
    overrides,
    skills,
  ] = await Promise.all([
    ctx.prisma.candidate.findUnique({
      where: { id: a.candidateId },
      select: { phone: true, resumeFileId: true },
    }),
    ctx.prisma.job.findUnique({
      where: { id: a.job.id },
      select: { title: true, status: true, jdFileId: true },
    }),
    ctx.prisma.application.findUnique({ where: { id: a.appId }, select: { status: true } }),
    ctx.prisma.interviewTemplate.findUnique({
      where: { id: a.template.id },
      select: { status: true, updatedAt: true },
    }),
    ctx.prisma.user.findUnique({
      where: { id: a.recruiter.id },
      select: { status: true, role: true },
    }),
    ctx.prisma.userInvite.findUnique({ where: { id: a.inviteId }, select: { revokedAt: true } }),
    ctx.prisma.applicationDecision.count(),
    ctx.prisma.reviewNote.count(),
    ctx.prisma.scoreOverride.count(),
    ctx.prisma.jobSkill.count({ where: { jobId: a.job.id } }),
  ]);
  return {
    candidate,
    job,
    application,
    template,
    recruiter,
    invite,
    decisions,
    notes,
    overrides,
    skills,
  };
}
