import {
  templateListResponseSchema,
  templateSchema,
  type Template,
  type UpdateTemplateRequest,
} from '@aiinterviewer/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { loginAgent } from '../../../test/auth-helpers';
import { createJob, createOrgWithTeam } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';
import { interviewPlanOutput } from '../../llm/__tests__/fixtures/interview-plan';
import { LlmProviderError } from '../../llm/llm.types';
import { PROMPT_IDS } from '../../llm/prompts';

// F08-S6 (read + edit + regenerate one question) and F08-S7 (approve, supersede, new draft).

const ctx = setupIntegration();

async function team() {
  const t = await createOrgWithTeam(ctx.prisma);
  const job = await createJob(ctx.prisma, {
    orgId: t.org.id,
    title: 'Senior Backend Engineer',
    skills: [
      { name: 'TypeScript', weight: 5, mustHave: true },
      { name: 'PostgreSQL', weight: 4, mustHave: true },
      { name: 'System design', weight: 4 },
      { name: 'Communication', weight: 3, category: 'BEHAVIORAL' },
    ],
    settings: { durationMinutes: 30, maxQuestions: 8 },
  });
  return {
    ...t,
    job,
    recruiterAgent: await loginAgent(ctx.app, t.recruiter.email),
    viewerAgent: await loginAgent(ctx.app, t.viewer.email),
  };
}

type Team = Awaited<ReturnType<typeof team>>;

/** Generates a plan through the API and returns the stored DRAFT. */
async function draft({ job, recruiterAgent }: Team): Promise<Template> {
  ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: interviewPlanOutput });
  const { body } = await recruiterAgent.post(`/api/v1/jobs/${job.id}/templates/generate`);
  await ctx.runQueuedJobs();
  const res = await recruiterAgent.get(templatePath(body.id)).expect(200);
  return templateSchema.parse(res.body);
}

const templatePath = (id: string) => `/api/v1/templates/${id}`;
const approvePath = (id: string) => `/api/v1/templates/${id}/approve`;
const draftsPath = (id: string) => `/api/v1/templates/${id}/drafts`;
const regeneratePath = (id: string, qid: string) =>
  `/api/v1/templates/${id}/questions/${qid}/regenerate`;

/** The edit request that leaves the template's sections exactly as they are. */
function sectionsOf(t: Template): NonNullable<UpdateTemplateRequest['sections']> {
  return t.sections.map((s) => ({
    id: s.id,
    title: s.title,
    timeBudgetMinutes: s.timeBudgetMinutes,
    questions: s.questions.map((q) => ({
      id: q.id,
      text: q.text,
      intent: q.intent,
      difficulty: q.difficulty,
      expectedSignals: q.expectedSignals,
      followUpHints: q.followUpHints,
    })),
  }));
}

const complianceCalls = () => ctx.llm.calls.filter((c) => c.promptId === 'question-compliance');

const regenerated = {
  text: 'Tell me about an index you added that did not help. What did you learn?',
  intent: 'Finds out how the candidate validates indexing decisions.',
  difficulty: 'HARD',
  expectedSignals: ['Measured before and after'],
  followUpHints: ['Ask how they would detect it earlier'],
};

describe('GET /jobs/:jobId/templates + GET /templates/:id (S6)', () => {
  it('lists versions newest first and returns the full plan to every signed-in role', async () => {
    const t = await team();
    const first = await draft(t);
    const second = await draft(t);

    const list = await t.viewerAgent.get(`/api/v1/jobs/${t.job.id}/templates`).expect(200);
    expect(templateListResponseSchema.parse(list.body).data).toMatchObject([
      { id: second.id, version: 2, status: 'DRAFT', sectionCount: 5, questionCount: 7 },
      { id: first.id, version: 1, status: 'DRAFT', approvedAt: null },
    ]);

    const res = await t.viewerAgent.get(templatePath(first.id)).expect(200);
    const template = templateSchema.parse(res.body);
    expect(template.sections.map((s) => s.title)).toEqual(
      interviewPlanOutput.sections.map((s) => s.title),
    );
    expect(template.sections[1]).toMatchObject({ skillName: 'TypeScript' });
    expect(template.rubric.map((c) => c.skillName)).toEqual([
      'TypeScript',
      'PostgreSQL',
      'System design',
      'Communication',
    ]);
  });
});

describe('PATCH /templates/:id (S6)', () => {
  it('rewords, adds and reorders; only changed questions are re-checked', async () => {
    const t = await team();
    const before = await draft(t);
    ctx.llm.calls.length = 0;
    // Changed questions are reviewed in plan order: Q1 = the new warm-up one, Q2 = the reworded.
    ctx.llm.script(PROMPT_IDS.questionCompliance, {
      toolInput: { flags: [{ questionKey: 'Q2', category: 'AGE', reason: 'Asks about age.' }] },
    });

    const sections = sectionsOf(before);
    const [warmUp, ts] = [sections[0]!, sections[1]!];
    ts.questions[0]!.text = 'How old were you when you first used TypeScript?';
    ts.questions.reverse();
    warmUp.questions.push({
      text: 'What are you most proud of in your recent work?',
      intent: 'Warm-up.',
      difficulty: 'EASY',
      expectedSignals: ['A concrete piece of work'],
      followUpHints: [],
    });
    const res = await t.recruiterAgent
      .patch(templatePath(before.id))
      .send({ sections })
      .expect(200);
    const after = templateSchema.parse(res.body);

    // One review call holding just the two changed questions.
    expect(complianceCalls()).toHaveLength(1);
    expect(JSON.stringify(complianceCalls()[0]!.messages)).toContain('How old were you');
    expect(JSON.stringify(complianceCalls()[0]!.messages)).not.toContain('backend system');

    const tsAfter = after.sections[1]!;
    expect(tsAfter.questions.map((q) => q.id)).toEqual(
      [...before.sections[1]!.questions].reverse().map((q) => q.id),
    );
    const reworded = tsAfter.questions[1]!;
    expect(reworded).toMatchObject({ editedByUser: true, isAiGenerated: true });
    expect(reworded.complianceFlags.map((f) => `${f.source}:${f.category}`).sort()).toEqual([
      'AI:AGE',
      'RULE:AGE',
    ]);
    expect(tsAfter.questions[0]).toMatchObject({ editedByUser: false, complianceFlags: [] });
    expect(after.sections[0]!.questions[1]).toMatchObject({
      isAiGenerated: false,
      editedByUser: true,
      order: 1,
      complianceFlags: [],
    });
    expect(after.rubric).toEqual(before.rubric);
  });

  it('edits the rubric only, without touching questions or calling the AI', async () => {
    const t = await team();
    const before = await draft(t);
    ctx.llm.calls.length = 0;
    const rubric = before.rubric.map(({ id, description, level1, level3, level5 }) => ({
      id,
      description,
      level1,
      level3,
      level5,
      weight: 1,
    }));
    const res = await t.recruiterAgent.patch(templatePath(before.id)).send({ rubric }).expect(200);
    expect(res.body.rubric.map((c: { weight: number }) => c.weight)).toEqual([1, 1, 1, 1]);
    expect(res.body.sections).toEqual(before.sections);
    expect(ctx.llm.calls).toHaveLength(0);
  });

  it('rejects unknown ids, empty bodies and invalid content (400)', async () => {
    const t = await team();
    const before = await draft(t);
    const sections = sectionsOf(before);
    sections[0]!.questions[0]!.id = crypto.randomUUID();
    const res = await t.recruiterAgent
      .patch(templatePath(before.id))
      .send({ sections })
      .expect(400);
    expect(res.body.error.details[0].path).toBe('sections.0.questions.0.id');

    await t.recruiterAgent.patch(templatePath(before.id)).send({}).expect(400);
    const blank = sectionsOf(before);
    blank[0]!.questions[0]!.text = '  ';
    await t.recruiterAgent.patch(templatePath(before.id)).send({ sections: blank }).expect(400);
  });

  it('stores nothing when the compliance review is unavailable (503)', async () => {
    const t = await team();
    const before = await draft(t);
    ctx.llm.script(PROMPT_IDS.questionCompliance, {
      error: new LlmProviderError('overloaded', 'down'),
    });
    const sections = sectionsOf(before);
    sections[0]!.questions[0]!.text = 'A brand new warm-up question?';
    await t.recruiterAgent.patch(templatePath(before.id)).send({ sections }).expect(503);

    const res = await t.recruiterAgent.get(templatePath(before.id)).expect(200);
    expect(res.body.sections).toEqual(before.sections);
  });

  it('answers 409 for an approved template (S6 check)', async () => {
    const t = await team();
    const before = await draft(t);
    await t.recruiterAgent.post(approvePath(before.id)).expect(200);

    const res = await t.recruiterAgent
      .patch(templatePath(before.id))
      .send({ sections: sectionsOf(before) })
      .expect(409);
    expect(res.body.error.message).toMatch(/Approved templates are locked/);
    await t.recruiterAgent
      .post(regeneratePath(before.id, before.sections[0]!.questions[0]!.id))
      .send({})
      .expect(409);
  });
});

describe('POST /templates/:id/questions/:questionId/regenerate (S6)', () => {
  it('replaces one question with a new AI one and reviews it', async () => {
    const t = await team();
    const before = await draft(t);
    const target = before.sections[2]!.questions[0]!; // PostgreSQL
    ctx.llm.calls.length = 0;
    ctx.llm.script(PROMPT_IDS.questionRegenerate, { toolInput: regenerated });

    const res = await t.recruiterAgent
      .post(regeneratePath(before.id, target.id))
      .send({ instruction: 'Make it about indexing' })
      .expect(200);
    const after = templateSchema.parse(res.body);

    expect(after.sections[2]!.questions[0]).toMatchObject({
      id: target.id,
      ...regenerated,
      isAiGenerated: true,
      editedByUser: false,
      complianceFlags: [],
    });
    // Everything else is unchanged.
    expect(after.sections[2]!.questions[1]).toEqual(before.sections[2]!.questions[1]);

    const [call, review] = ctx.llm.calls;
    expect(call!.promptId).toBe('question-regenerate');
    const user = JSON.stringify(call!.messages);
    expect(user).toContain('Skill assessed: PostgreSQL (TECHNICAL)');
    expect(user).toContain('recruiter_wish');
    expect(user).toContain('Make it about indexing');
    expect(review!.promptId).toBe('question-compliance');
  });

  it('asks the model again when it repeats the current question', async () => {
    const t = await team();
    const before = await draft(t);
    const target = before.sections[1]!.questions[0]!;
    ctx.llm.script(PROMPT_IDS.questionRegenerate, [
      { toolInput: { ...regenerated, text: target.text } },
      { toolInput: regenerated },
    ]);
    const res = await t.recruiterAgent
      .post(regeneratePath(before.id, target.id))
      .send({})
      .expect(200);
    expect(res.body.sections[1].questions[0].text).toBe(regenerated.text);
    expect(ctx.llm.calls.filter((c) => c.promptId === 'question-regenerate')).toHaveLength(2);
  });

  it('answers 404 for a question of another template', async () => {
    const t = await team();
    const a = await draft(t);
    const b = await draft(t);
    await t.recruiterAgent
      .post(regeneratePath(a.id, b.sections[0]!.questions[0]!.id))
      .send({})
      .expect(404);
  });
});

describe('POST /templates/:id/approve (S7)', () => {
  it('approves a draft and supersedes the previously approved version (S7 check)', async () => {
    const t = await team();
    const v1 = await draft(t);
    const res = await t.recruiterAgent.post(approvePath(v1.id)).expect(200);
    expect(res.body).toMatchObject({ status: 'APPROVED', approvedById: t.recruiter.id });
    expect(res.body.approvedAt).toEqual(expect.any(String));

    const v2 = await draft(t);
    await t.recruiterAgent.post(approvePath(v2.id)).send({}).expect(200);

    const list = await t.recruiterAgent.get(`/api/v1/jobs/${t.job.id}/templates`).expect(200);
    expect(list.body.data.map((x: Template) => [x.version, x.status])).toEqual([
      [2, 'APPROVED'],
      [1, 'SUPERSEDED'],
    ]);
    // Superseded versions stay locked too.
    await t.recruiterAgent.post(approvePath(v1.id)).expect(409);
    await t.recruiterAgent
      .patch(templatePath(v1.id))
      .send({ sections: sectionsOf(v1) })
      .expect(409);
  });

  it('refuses a plan that no longer fits the job settings', async () => {
    const t = await team();
    const v1 = await draft(t);
    await ctx.prisma.jobInterviewSettings.update({
      where: { jobId: t.job.id },
      data: { durationMinutes: 20, maxQuestions: 5 },
    });
    const res = await t.recruiterAgent.post(approvePath(v1.id)).expect(409);
    expect(res.body.error.details.problems).toEqual([
      'Section times add up to 30 minutes; the interview lasts 20.',
      'The plan has 7 questions; the job allows 5.',
    ]);
  });

  it('needs an explicit acknowledgement while questions carry compliance flags', async () => {
    const t = await team();
    ctx.llm.script(PROMPT_IDS.questionCompliance, {
      toolInput: { flags: [{ questionKey: 'Q2', category: 'OTHER', reason: 'Check wording.' }] },
    });
    const v1 = await draft(t);

    const res = await t.recruiterAgent.post(approvePath(v1.id)).expect(409);
    expect(res.body.error.details).toEqual({ flaggedQuestions: 1 });
    await t.recruiterAgent
      .post(approvePath(v1.id))
      .send({ acknowledgeComplianceFlags: true })
      .expect(200);
  });
});

describe('POST /templates/:id/drafts (S7)', () => {
  it('copies an approved version into a new editable draft; the approved one stays as it was', async () => {
    const t = await team();
    const v1 = await draft(t);
    await t.recruiterAgent.post(approvePath(v1.id)).expect(200);

    const res = await t.recruiterAgent.post(draftsPath(v1.id)).expect(201);
    const v2 = templateSchema.parse(res.body);
    expect(res.headers.location).toBe(templatePath(v2.id));
    expect(v2).toMatchObject({ version: 2, status: 'DRAFT', approvedAt: null });
    const strip = (x: Template) =>
      x.sections.map(({ id: _id, questions, ...s }) => ({
        ...s,
        questions: questions.map(({ id: _qid, ...q }) => q),
      }));
    expect(strip(v2)).toEqual(strip(v1));

    const sections = sectionsOf(v2);
    sections[0]!.title = 'Introduction';
    await t.recruiterAgent.patch(templatePath(v2.id)).send({ sections }).expect(200);
    const original = await t.recruiterAgent.get(templatePath(v1.id)).expect(200);
    expect(original.body).toMatchObject({ status: 'APPROVED' });
    expect(original.body.sections[0].title).toBe('Warm-up');
  });

  it('refuses failed versions', async () => {
    const t = await team();
    ctx.llm.script(PROMPT_IDS.interviewPlan, { toolInput: { sections: [], rubric: [] } });
    const { body } = await t.recruiterAgent.post(`/api/v1/jobs/${t.job.id}/templates/generate`);
    await ctx.runQueuedJobs();
    await t.recruiterAgent.post(draftsPath(body.id)).expect(409);
  });
});

describe('auth, roles and tenancy (S6/S7)', () => {
  it('requires sign-in, and ADMIN or RECRUITER to change anything', async () => {
    const t = await team();
    const v1 = await draft(t);
    const qid = v1.sections[0]!.questions[0]!.id;

    await request(ctx.app).get(templatePath(v1.id)).expect(401);
    await request(ctx.app).get(`/api/v1/jobs/${t.job.id}/templates`).expect(401);
    await request(ctx.app).patch(templatePath(v1.id)).send({}).expect(401);

    await t.viewerAgent
      .patch(templatePath(v1.id))
      .send({ sections: sectionsOf(v1) })
      .expect(403);
    await t.viewerAgent.post(regeneratePath(v1.id, qid)).send({}).expect(403);
    await t.viewerAgent.post(approvePath(v1.id)).expect(403);
    await t.viewerAgent.post(draftsPath(v1.id)).expect(403);
  });

  it('hides other organisations’ templates (cross-tenant → 404)', async () => {
    const a = await team();
    const b = await team();
    const v1 = await draft(a);
    const qid = v1.sections[0]!.questions[0]!.id;

    await b.recruiterAgent.get(`/api/v1/jobs/${a.job.id}/templates`).expect(404);
    await b.recruiterAgent.get(templatePath(v1.id)).expect(404);
    await b.recruiterAgent
      .patch(templatePath(v1.id))
      .send({ sections: sectionsOf(v1) })
      .expect(404);
    await b.recruiterAgent.post(regeneratePath(v1.id, qid)).send({}).expect(404);
    await b.recruiterAgent.post(approvePath(v1.id)).expect(404);
    await b.recruiterAgent.post(draftsPath(v1.id)).expect(404);

    const still = await a.recruiterAgent.get(templatePath(v1.id)).expect(200);
    expect(still.body.status).toBe('DRAFT');
  });

  it('validates ids', async () => {
    const t = await team();
    await t.recruiterAgent.get(templatePath('nope')).expect(400);
    await t.recruiterAgent.get('/api/v1/jobs/nope/templates').expect(400);
    await t.recruiterAgent.post(regeneratePath(crypto.randomUUID(), 'nope')).send({}).expect(400);
  });
});
