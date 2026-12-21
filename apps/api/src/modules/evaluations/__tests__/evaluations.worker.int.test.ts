import { beforeEach, describe, expect, it } from 'vitest';

import { consentedCandidate } from '../../../test/candidate-helpers';
import {
  finishedInterview,
  NODE_ANSWER,
  PG_ANSWER,
  scriptGoodEvaluation,
  skillOf,
} from '../../../test/evaluation-helpers';
import { setupIntegration } from '../../../test/integration/setup';
import { LlmProviderError } from '../../llm/llm.types';
import { PROMPT_IDS } from '../../llm/prompts';

// F10-S7 — the evaluation worker: completed interview → evaluation COMPLETED; retries; FAILED with
// a reason; idempotent. Runs the queued jobs the way the BullMQ worker would (fake LLM).

const ctx = setupIntegration();
const down = () => ({ error: new LlmProviderError('overloaded', 'Overloaded', 529) });

beforeEach(() => scriptGoodEvaluation(ctx));

const evaluationsOf = (sessionId: string) =>
  ctx.prisma.evaluation.findMany({
    where: { sessionId },
    include: { skillScores: { orderBy: { weight: 'desc' } } },
  });
const callsTo = (promptId: string) => ctx.llm.calls.filter((c) => c.promptId === promptId);

describe('evaluation worker', () => {
  it('scores every skill with verified evidence, aggregates in code and marks the application EVALUATED', async () => {
    const f = await finishedInterview(ctx);
    const before = ctx.llm.calls.length;
    await ctx.evaluationQueue.enqueue({ orgId: f.org.id, sessionId: f.session.id });
    expect(await ctx.runEvaluations()).toBe(0);

    const [evaluation] = await evaluationsOf(f.session.id);
    expect(evaluation).toMatchObject({
      status: 'COMPLETED',
      errorCode: null,
      // (5×4 + 3×3) / 8 = 3.625 → 3.63
      overallScore: 3.63,
      aiOverallScore: 3.63,
      recommendation: 'YES',
      aiRecommendation: 'YES',
      insufficientData: false,
      summary: 'A solid interview with concrete database work.',
      strengths: ['Query tuning with measurement'],
      concerns: ['Limited depth on service reliability'],
      promptVersion: 'skill-score@v1 evaluation-summary@v1',
      modelVersion: 'claude-opus-5-5 claude-sonnet-5-5',
      requestedById: null,
    });
    expect(evaluation!.startedAt).not.toBeNull();
    expect(evaluation!.completedAt).not.toBeNull();
    const messages = await ctx.prisma.sessionMessage.findMany({
      where: { sessionId: f.session.id },
      orderBy: { seq: 'asc' },
    });
    expect(
      evaluation!.skillScores.map((s) => [s.skillName, s.score, s.aiScore, s.mustHave]),
    ).toEqual([
      ['PostgreSQL', 4, 4, true],
      ['Node.js', 3, 3, false],
    ]);
    expect(evaluation!.skillScores[0]!.evidence).toEqual([
      {
        messageId: messages[1]!.id,
        seq: 2,
        quote: 'added a composite index on account_id and issued_at',
      },
    ]);
    expect(
      (await ctx.prisma.application.findUnique({ where: { id: f.application.id } }))!.status,
    ).toBe('EVALUATED');

    // One call per skill plus the summary; the transcript goes only to skill-score.
    const calls = ctx.llm.calls.slice(before);
    expect(calls.map((c) => c.promptId)).toEqual([
      PROMPT_IDS.skillScore,
      PROMPT_IDS.skillScore,
      PROMPT_IDS.evaluationSummary,
    ]);
    expect(JSON.stringify(calls[2]!.messages)).not.toContain(PG_ANSWER);
    expect(JSON.stringify(calls[0]!.messages)).toContain(PG_ANSWER);
    expect(JSON.stringify(calls[0]!.messages)).not.toContain(NODE_ANSWER);
  });

  it('a skill the interview never reached is insufficient data, without a model call', async () => {
    const f = await finishedInterview(ctx, { answerNode: false });
    const before = callsTo(PROMPT_IDS.skillScore).length;
    await ctx.evaluationQueue.enqueue({ orgId: f.org.id, sessionId: f.session.id });
    await ctx.runEvaluations();

    const [evaluation] = await evaluationsOf(f.session.id);
    expect(callsTo(PROMPT_IDS.skillScore).length - before).toBe(1);
    expect(evaluation!.skillScores.find((s) => s.skillName === 'Node.js')).toMatchObject({
      score: null,
      confidence: null,
    });
    // Only PostgreSQL (weight 5 of 8) scored: 4.00, recommendation still given (≥ half the weight).
    expect(evaluation).toMatchObject({
      overallScore: 4,
      recommendation: 'YES',
      insufficientData: false,
    });
  });

  it('fabricated evidence is dropped; a score left without evidence is not kept', async () => {
    const f = await finishedInterview(ctx);
    ctx.llm.script(PROMPT_IDS.skillScore, (request) => ({
      toolInput: {
        insufficientEvidence: false,
        score: skillOf(request) === 'PostgreSQL' ? 5 : 2,
        confidence: 'HIGH',
        rationale: 'Assessment.',
        evidence: [{ messageRef: 'm2', quote: 'I have led database teams for fifteen years' }],
      },
    }));
    await ctx.evaluationQueue.enqueue({ orgId: f.org.id, sessionId: f.session.id });
    await ctx.runEvaluations();

    const [evaluation] = await evaluationsOf(f.session.id);
    for (const s of evaluation!.skillScores) {
      expect(s).toMatchObject({ score: null, evidence: [], rejectedEvidence: 1 });
    }
    expect(evaluation).toMatchObject({
      status: 'COMPLETED',
      overallScore: null,
      recommendation: null,
      insufficientData: true,
    });
    expect(evaluation!.summary).toMatch(/Too little of the interview could be assessed/);
  });

  it('retries when the AI is briefly unavailable, then completes', async () => {
    const f = await finishedInterview(ctx);
    ctx.llm.script(PROMPT_IDS.evaluationSummary, [
      down(),
      { toolInput: { summary: 'Fine.', strengths: [], concerns: [] } },
    ]);
    await ctx.evaluationQueue.enqueue({ orgId: f.org.id, sessionId: f.session.id });
    expect(await ctx.runEvaluations()).toBe(0);
    const evaluations = await evaluationsOf(f.session.id);
    expect(evaluations).toHaveLength(1);
    expect(evaluations[0]).toMatchObject({ status: 'COMPLETED', summary: 'Fine.' });
  });

  it('marks FAILED with the reason after the last attempt; the application stays COMPLETED', async () => {
    const f = await finishedInterview(ctx);
    ctx.llm.script(PROMPT_IDS.skillScore, down());
    await ctx.evaluationQueue.enqueue({ orgId: f.org.id, sessionId: f.session.id });
    expect(await ctx.runEvaluations()).toBe(0); // handled: the last attempt records the failure

    const [evaluation] = await evaluationsOf(f.session.id);
    expect(evaluation).toMatchObject({
      status: 'FAILED',
      errorCode: 'AI_UNAVAILABLE',
      skillScores: [],
    });
    expect(
      (await ctx.prisma.application.findUnique({ where: { id: f.application.id } }))!.status,
    ).toBe('COMPLETED');
  });

  it('a refusal fails at once (no retry)', async () => {
    const f = await finishedInterview(ctx);
    ctx.llm.script(PROMPT_IDS.skillScore, { stopReason: 'refusal', toolInput: {} });
    const before = callsTo(PROMPT_IDS.skillScore).length;
    await ctx.evaluationQueue.enqueue({ orgId: f.org.id, sessionId: f.session.id });
    await ctx.runEvaluations();
    expect(callsTo(PROMPT_IDS.skillScore).length - before).toBe(1);
    expect((await evaluationsOf(f.session.id))[0]).toMatchObject({
      status: 'FAILED',
      errorCode: 'AI_REFUSED',
    });
  });

  it('a template without a rubric fails with NO_RUBRIC', async () => {
    const f = await finishedInterview(ctx, { rubric: false });
    await ctx.evaluationQueue.enqueue({ orgId: f.org.id, sessionId: f.session.id });
    await ctx.runEvaluations();
    expect((await evaluationsOf(f.session.id))[0]).toMatchObject({
      status: 'FAILED',
      errorCode: 'NO_RUBRIC',
    });
  });

  it('is idempotent: the automatic job runs once per interview', async () => {
    const f = await finishedInterview(ctx);
    const job = { orgId: f.org.id, sessionId: f.session.id };
    await ctx.evaluationQueue.enqueue(job);
    await ctx.runEvaluations();
    const before = ctx.llm.calls.length;
    await ctx.evaluationQueue.enqueue(job); // e.g. a duplicate delivery
    await ctx.runEvaluations();
    expect(ctx.llm.calls.length).toBe(before);
    expect(await evaluationsOf(f.session.id)).toHaveLength(1);
  });

  it('a job with another organisation id finds nothing (tenant-scoped)', async () => {
    const f = await finishedInterview(ctx);
    const other = await finishedInterview(ctx);
    await ctx.evaluationQueue.enqueue({ orgId: other.org.id, sessionId: f.session.id });
    await ctx.runEvaluations();
    expect(await evaluationsOf(f.session.id)).toEqual([]);
  });

  it('end to end: a candidate ends a live interview and the queued evaluation completes', async () => {
    const c = await consentedCandidate(ctx, { sections: [1] });
    ctx.llm.script(PROMPT_IDS.interviewerTurn, { text: 'Thank you. Demo question?' });
    ctx.llm.script(PROMPT_IDS.answerSignal, {
      toolInput: { kind: 'ANSWER', needsFollowUp: false, followUpFocus: null },
    });
    await c.agent.post('/api/v1/session/start').expect(200);
    await c.agent.get('/api/v1/session/stream').expect(200);
    await c.agent.post('/api/v1/session/messages').send({ content: PG_ANSWER }).expect(201);
    await c.agent.get('/api/v1/session/stream').expect(200);

    // The demo template has no skills or rubric: link its section to a rubric criterion.
    const section = await ctx.prisma.templateSection.findFirstOrThrow({
      where: { templateId: c.template.id },
    });
    await ctx.prisma.templateSection.update({
      where: { id: section.id },
      data: { skillName: 'PostgreSQL' },
    });
    await ctx.prisma.rubricCriterion.create({
      data: {
        templateId: c.template.id,
        skillName: 'PostgreSQL',
        description: 'PostgreSQL experience.',
        level1: 'None.',
        level3: 'Some.',
        level5: 'Deep.',
        weight: 4,
      },
    });
    const session = await ctx.prisma.interviewSession.findFirstOrThrow({
      where: { applicationId: c.application.id },
    });
    expect(session.status).toBe('COMPLETED');
    expect(ctx.evaluationQueue.jobs).toEqual([{ orgId: c.org.id, sessionId: session.id }]);

    await ctx.runEvaluations();
    const [evaluation] = await evaluationsOf(session.id);
    expect(evaluation).toMatchObject({ status: 'COMPLETED', overallScore: 4 });
    expect(
      (await ctx.prisma.application.findUnique({ where: { id: c.application.id } }))!.status,
    ).toBe('EVALUATED');
  });
});
