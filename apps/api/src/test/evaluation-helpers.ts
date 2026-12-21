import { PROMPT_IDS } from '../modules/llm/prompts';
import type { LlmRequest } from '../modules/llm/llm.types';

import { loginAgent } from './auth-helpers';
import {
  createApplication,
  createInterviewSession,
  createJob,
  createOrgWithTeam,
} from './factories';
import type { IntegrationContext } from './integration/setup';

// F10 integration helpers: a finished interview written straight to the database (no live
// session needed), and fake-LLM scripts for the evaluation prompts. Demo data only.

export const PG_ANSWER =
  'Our billing report took 40 seconds. I ran EXPLAIN ANALYZE, found a sequential scan, and added a composite index on account_id and issued_at; it dropped to 300 ms.';
export const NODE_ANSWER =
  'I ran an order service in Node.js at 2,000 requests per second. We set timeouts on every outbound call and used a circuit breaker for the payment provider.';

/**
 * Job with two skills (PostgreSQL: must-have, weight 5; Node.js: weight 3), an approved template
 * with one section and question per skill plus a rubric, and a finished interview whose transcript
 * answers both questions (or only PostgreSQL with `answerNode: false`).
 */
export async function finishedInterview(
  ctx: IntegrationContext,
  options: {
    sessionStatus?: 'COMPLETED' | 'ABANDONED' | 'ACTIVE';
    applicationStatus?: 'IN_PROGRESS' | 'COMPLETED';
    answerNode?: boolean;
    rubric?: boolean;
  } = {},
) {
  const team = await createOrgWithTeam(ctx.prisma);
  const job = await createJob(ctx.prisma, {
    orgId: team.org.id,
    status: 'OPEN',
    title: 'Senior Backend Engineer',
    skills: [
      { name: 'PostgreSQL', weight: 5, mustHave: true },
      { name: 'Node.js', weight: 3 },
    ],
  });
  const skills = await ctx.prisma.jobSkill.findMany({
    where: { jobId: job.id },
    orderBy: { position: 'asc' },
  });
  const [pgSkill, nodeSkill] = skills as [(typeof skills)[number], (typeof skills)[number]];
  const template = await ctx.prisma.interviewTemplate.create({
    data: {
      orgId: team.org.id,
      jobId: job.id,
      version: 1,
      status: 'APPROVED',
      approvedAt: new Date(),
      sections: {
        create: [pgSkill, nodeSkill].map((skill, i) => ({
          order: i + 1,
          title: skill.name,
          skillId: skill.id,
          skillName: skill.name,
          timeBudgetMinutes: 10,
          questions: {
            create: [
              {
                order: 1,
                text: `Tell me about your work with ${skill.name}.`,
                intent: `Depth of ${skill.name} experience.`,
                difficulty: 'MEDIUM' as const,
                expectedSignals: ['A concrete example'],
                followUpHints: [],
              },
            ],
          },
        })),
      },
      rubric:
        options.rubric === false
          ? undefined
          : {
              create: [pgSkill, nodeSkill].map((skill) => ({
                skillId: skill.id,
                skillName: skill.name,
                description: `Practical ${skill.name} experience.`,
                level1: 'No concrete example.',
                level3: 'A relevant example with some reasoning.',
                level5: 'A detailed example with trade-offs and measurement.',
                weight: skill.weight,
              })),
            },
    },
    include: { sections: { orderBy: { order: 'asc' }, include: { questions: true } } },
  });
  const application = await createApplication(ctx.prisma, {
    orgId: team.org.id,
    jobId: job.id,
    status: options.applicationStatus ?? 'COMPLETED',
  });
  const session = await createInterviewSession(ctx.prisma, {
    orgId: team.org.id,
    applicationId: application.id,
    templateId: template.id,
    status: options.sessionStatus ?? 'COMPLETED',
  });
  const [pgQ, nodeQ] = template.sections.map((s) => s.questions[0]!.id) as [string, string];
  const transcript: { role: 'INTERVIEWER' | 'CANDIDATE'; content: string; q: string | null }[] = [
    { role: 'INTERVIEWER', content: 'Welcome. Tell me about your work with PostgreSQL.', q: pgQ },
    { role: 'CANDIDATE', content: PG_ANSWER, q: pgQ },
    ...(options.answerNode === false
      ? []
      : [
          {
            role: 'INTERVIEWER' as const,
            content: 'Tell me about your work with Node.js.',
            q: nodeQ,
          },
          { role: 'CANDIDATE' as const, content: NODE_ANSWER, q: nodeQ },
        ]),
    { role: 'INTERVIEWER', content: 'Thank you, the interview is complete.', q: null },
  ];
  await ctx.prisma.sessionMessage.createMany({
    data: transcript.map((m, i) => ({
      sessionId: session.id,
      seq: i + 1,
      role: m.role,
      content: m.content,
      templateQuestionId: m.q,
    })),
  });
  await ctx.prisma.interviewSession.update({
    where: { id: session.id },
    data: { nextSeq: transcript.length + 1, endedAt: new Date() },
  });

  const [recruiterAgent, viewerAgent] = await Promise.all([
    loginAgent(ctx.app, team.recruiter.email),
    loginAgent(ctx.app, team.viewer.email),
  ]);
  return { ...team, job, template, application, session, recruiterAgent, viewerAgent };
}

/** "Skill assessed: X" of a skill-score request. */
export const skillOf = (request: LlmRequest) => {
  const first = request.messages.find((m) => m.role === 'user')?.content;
  const text = typeof first === 'string' ? first : '';
  return /^Skill assessed: (.+)$/m.exec(text)?.[1] ?? '';
};

/** Scripts both evaluation prompts with good answers: PostgreSQL 4, Node.js 3. */
export function scriptGoodEvaluation(ctx: IntegrationContext) {
  ctx.llm.script(PROMPT_IDS.skillScore, (request) =>
    skillOf(request) === 'PostgreSQL'
      ? {
          toolInput: {
            insufficientEvidence: false,
            score: 4,
            confidence: 'HIGH',
            rationale: 'A concrete, measured example with a clear trade-off.',
            evidence: [
              { messageRef: 'm2', quote: 'added a composite index on account_id and issued_at' },
            ],
          },
        }
      : {
          toolInput: {
            insufficientEvidence: false,
            score: 3,
            confidence: 'MEDIUM',
            rationale: 'Relevant reliability practices, little depth.',
            evidence: [{ messageRef: 'm4', quote: 'We set timeouts on every outbound call' }],
          },
        },
  );
  ctx.llm.script(PROMPT_IDS.evaluationSummary, {
    toolInput: {
      summary: 'A solid interview with concrete database work.',
      strengths: ['Query tuning with measurement'],
      concerns: ['Limited depth on service reliability'],
    },
  });
}
