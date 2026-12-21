import { auditLogEntrySchema } from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { loginAgent } from '../../../test/auth-helpers';
import { createOrgWithTeam } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { addCandidate, resultsJob } from '../../../test/report-helpers';

// F12-S4 / S5 — sensitive actions leave an audit entry (ids, never PII); admins can read and
// filter the trail of their own organisation only.

const ctx = setupIntegration();

const SIGN_IN_ACTIONS = ['LOGIN_SUCCEEDED', 'LOGIN_FAILED', 'LOGOUT', 'PASSWORD_RESET'] as const;
const clearSignIns = () =>
  ctx.prisma.auditLog.deleteMany({ where: { action: { in: [...SIGN_IN_ACTIONS] } } });

async function setup() {
  const f = await resultsJob(ctx);
  const c = await addCandidate(ctx, f, {
    firstName: 'Jane',
    lastName: 'Doe',
    email: 'jane.doe@example.com',
    scores: { pg: 4, node: 3, comms: 4 },
  });
  const adminAgent = await loginAgent(ctx.app, f.admin.email);
  // The fixtures' own sign-ins are audited too; start each test from an empty trail.
  await clearSignIns();
  return { ...f, adminAgent, candidateId: c.candidate.id, appId: c.application.id };
}

const entries = (orgId: string) =>
  ctx.prisma.auditLog.findMany({ where: { orgId }, orderBy: { createdAt: 'asc' } });

describe('audit trail (S4)', () => {
  it('records views, changes, exports, decisions and erasure with the actor and resource', async () => {
    const f = await setup();
    const r = f.recruiterAgent;
    await r.get(`/api/v1/candidates/${f.candidateId}`).expect(200);
    await r
      .patch(`/api/v1/candidates/${f.candidateId}`)
      .send({ phone: '+44 20 7946 0000' })
      .expect(200);
    await r.get(`/api/v1/applications/${f.appId}/report`).expect(200);
    await r.get(`/api/v1/applications/${f.appId}/report.pdf`).expect(200);
    const evaluation = await r.get(`/api/v1/applications/${f.appId}/evaluation`).expect(200);
    const skillScoreId = evaluation.body.skillScores[0].id as string;
    await r
      .post(`/api/v1/skill-scores/${skillScoreId}/override`)
      .send({ score: 2, reason: 'Answer about indexes was mostly incorrect.' })
      .expect(200);
    await r
      .post(`/api/v1/applications/${f.appId}/decision`)
      .send({ decision: 'ADVANCE', note: 'Jane was great' })
      .expect(201);
    await r
      .post(`/api/v1/applications/${f.appId}/notes`)
      .send({ body: 'Call Jane back' })
      .expect(201);
    await r.get(`/api/v1/candidates/${f.candidateId}/export`).expect(200);
    await f.viewerAgent.get(`/api/v1/applications/${f.appId}/report`).expect(200);
    await r.delete(`/api/v1/candidates/${f.candidateId}`).expect(204);

    const rows = await entries(f.org.id);
    expect(rows.map((e) => e.action)).toEqual([
      'CANDIDATE_VIEWED',
      'CANDIDATE_UPDATED',
      'REPORT_VIEWED',
      'REPORT_EXPORTED',
      'EVALUATION_VIEWED',
      'SCORE_OVERRIDDEN',
      'DECISION_RECORDED',
      'NOTE_ADDED',
      'CANDIDATE_EXPORTED',
      'REPORT_VIEWED',
      'CANDIDATE_ERASED',
    ]);
    expect(rows[0]).toMatchObject({
      actorType: 'USER',
      actorId: f.recruiter.id,
      resourceType: 'CANDIDATE',
      resourceId: f.candidateId,
    });
    expect(rows[1]!.metadata).toEqual({ fields: 'phone' });
    expect(rows[5]).toMatchObject({
      resourceType: 'SKILL_SCORE',
      resourceId: skillScoreId,
      metadata: { newScore: 2 },
    });
    expect(rows[6]).toMatchObject({ resourceId: f.appId, metadata: { decision: 'ADVANCE' } });
    expect(rows[9]!.actorId).toBe(f.viewer.id);
    // The entries outlive the erased candidate, and never contain personal data.
    const stored = JSON.stringify(rows);
    for (const pii of ['Jane', 'Doe', 'jane.doe@example.com', '7946', 'indexes', 'Call']) {
      expect(stored).not.toContain(pii);
    }
  });

  it('does not audit refused or failed requests', async () => {
    const f = await setup();
    await f.viewerAgent
      .post(`/api/v1/applications/${f.appId}/decision`)
      .send({ decision: 'ADVANCE' })
      .expect(403);
    await f.recruiterAgent
      .get('/api/v1/candidates/00000000-0000-4000-8000-000000000000')
      .expect(404);
    await request(ctx.app).get(`/api/v1/applications/${f.appId}/report`).expect(401);
    expect(await entries(f.org.id)).toEqual([]);
  });
});

describe('GET /audit-logs (S5)', () => {
  it('is admin only', async () => {
    const f = await setup();
    await request(ctx.app).get('/api/v1/audit-logs').expect(401);
    await f.recruiterAgent.get('/api/v1/audit-logs').expect(403);
    await f.viewerAgent.get('/api/v1/audit-logs').expect(403);
    await f.adminAgent.get('/api/v1/audit-logs').expect(200);
  });

  it('lists newest first with actor names, and filters by user, action, resource and time', async () => {
    const f = await setup();
    const before = new Date(Date.now() - 1000).toISOString();
    await f.recruiterAgent.get(`/api/v1/candidates/${f.candidateId}`).expect(200);
    await f.viewerAgent.get(`/api/v1/applications/${f.appId}/report`).expect(200);
    await f.recruiterAgent.get(`/api/v1/applications/${f.appId}/report`).expect(200);

    const all = await f.adminAgent.get('/api/v1/audit-logs').expect(200);
    expect(all.body.meta).toEqual({ page: 1, pageSize: 20, total: 3 });
    const items = all.body.data.map((d: unknown) => auditLogEntrySchema.parse(d));
    expect(items[0]).toMatchObject({ action: 'REPORT_VIEWED', actorName: f.recruiter.name });
    expect(items[2]).toMatchObject({ action: 'CANDIDATE_VIEWED' });

    const byUser = await f.adminAgent.get(`/api/v1/audit-logs?actorId=${f.viewer.id}`).expect(200);
    expect(byUser.body.data).toHaveLength(1);
    expect(byUser.body.data[0].actorName).toBe(f.viewer.name);

    const byResource = await f.adminAgent
      .get(`/api/v1/audit-logs?resourceType=APPLICATION&resourceId=${f.appId}`)
      .expect(200);
    expect(byResource.body.meta.total).toBe(2);

    const byAction = await f.adminAgent
      .get('/api/v1/audit-logs?action=CANDIDATE_VIEWED')
      .expect(200);
    expect(byAction.body.meta.total).toBe(1);

    const inRange = await f.adminAgent.get(`/api/v1/audit-logs?from=${before}`).expect(200);
    expect(inRange.body.meta.total).toBe(3);
    const future = new Date(Date.now() + 60_000).toISOString();
    const none = await f.adminAgent.get(`/api/v1/audit-logs?from=${future}`).expect(200);
    expect(none.body.meta.total).toBe(0);

    const paged = await f.adminAgent.get('/api/v1/audit-logs?pageSize=2&page=2').expect(200);
    expect(paged.body.data).toHaveLength(1);

    await f.adminAgent.get('/api/v1/audit-logs?action=NOT_AN_ACTION').expect(400);
  });

  it('never shows another organisation’s entries', async () => {
    const f = await setup();
    await f.recruiterAgent.get(`/api/v1/candidates/${f.candidateId}`).expect(200);
    const other = await createOrgWithTeam(ctx.prisma);
    const otherAdmin = await loginAgent(ctx.app, other.admin.email);
    const res = await otherAdmin.get(`/api/v1/audit-logs?resourceId=${f.candidateId}`).expect(200);
    expect(res.body.meta.total).toBe(0);
    const all = await otherAdmin.get('/api/v1/audit-logs').expect(200);
    // Only the other admin's own sign-in; nothing from the first organisation.
    expect(all.body.data).toHaveLength(1);
    expect(all.body.data[0]).toMatchObject({ action: 'LOGIN_SUCCEEDED', actorId: other.admin.id });
  });
});

describe('sign-in events', () => {
  it('records sign-in, failed attempts on real accounts and sign-out, without emails', async () => {
    const f = await setup();
    await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: f.recruiter.email, password: 'not-the-password-1A!' })
      .expect(401);
    // An unknown email belongs to no organisation: nothing to record.
    await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody.here@example.com', password: 'not-the-password-1A!' })
      .expect(401);
    const agent = await loginAgent(ctx.app, f.recruiter.email);
    await agent.post('/api/v1/auth/logout').expect(204);

    // The failed-attempt write is not awaited by the login; wait for it to land.
    await expect
      .poll(async () => (await entries(f.org.id)).map((e) => e.action), { timeout: 5000 })
      .toEqual(['LOGIN_FAILED', 'LOGIN_SUCCEEDED', 'LOGOUT']);
    const [failed, ok, out] = await entries(f.org.id);
    expect(failed).toMatchObject({
      actorType: 'USER',
      actorId: null,
      resourceType: 'USER',
      resourceId: f.recruiter.id,
      metadata: { reason: 'WRONG_PASSWORD' },
    });
    expect(ok).toMatchObject({ actorId: f.recruiter.id, resourceId: f.recruiter.id });
    expect(out).toMatchObject({ actorId: f.recruiter.id });
    expect(JSON.stringify(await ctx.prisma.auditLog.findMany())).not.toContain('@example.com');

    const log = await f.adminAgent.get('/api/v1/audit-logs?action=LOGIN_FAILED').expect(200);
    expect(log.body.meta.total).toBe(1);
  });
});
