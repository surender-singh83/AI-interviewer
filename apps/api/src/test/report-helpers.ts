import type { Recommendation } from '@aiinterviewer/shared';

import { aggregateScores } from '../modules/evaluations/evaluation.aggregate';

import { loginAgent } from './auth-helpers';
import {
  createApplication,
  createCandidate,
  createInterviewSession,
  createJob,
  createOrgWithTeam,
  createTemplate,
} from './factories';
import type { IntegrationContext } from './integration/setup';

// F11 integration helpers: a job with interviewed candidates whose evaluations are written
// straight to the database, so tests control every score. Demo data only.

export type SkillKey = 'pg' | 'node' | 'comms';

export interface CandidateSpec {
  firstName: string;
  lastName: string;
  email?: string;
  /** Per skill: 1-5, or null for insufficient data. Omit `scores` for "not evaluated". */
  scores?: Record<SkillKey, number | null>;
  status?: 'COMPLETED' | 'EVALUATED' | 'IN_PROGRESS' | 'NEW';
  sessionStatus?: 'COMPLETED' | 'ABANDONED' | 'ACTIVE' | null;
  endedAt?: Date;
}

/** Org + team, an OPEN job with three skills and an approved template. */
export async function resultsJob(ctx: IntegrationContext, title = 'Platform Engineer') {
  const team = await createOrgWithTeam(ctx.prisma);
  const job = await createJob(ctx.prisma, {
    orgId: team.org.id,
    status: 'OPEN',
    title,
    skills: [
      { name: 'PostgreSQL', weight: 5, mustHave: true },
      { name: 'Node.js', weight: 3 },
      { name: 'Communication', weight: 2, category: 'BEHAVIORAL' },
    ],
  });
  const rows = await ctx.prisma.jobSkill.findMany({
    where: { jobId: job.id },
    orderBy: { position: 'asc' },
  });
  const skills = { pg: rows[0]!, node: rows[1]!, comms: rows[2]! };
  const template = await createTemplate(ctx.prisma, { orgId: team.org.id, jobId: job.id });
  const [recruiterAgent, viewerAgent] = await Promise.all([
    loginAgent(ctx.app, team.recruiter.email),
    loginAgent(ctx.app, team.viewer.email),
  ]);
  return { ...team, job, skills, template, recruiterAgent, viewerAgent };
}

export type ResultsJob = Awaited<ReturnType<typeof resultsJob>>;

/** Adds a candidate with an interview (unless sessionStatus is null) and maybe an evaluation. */
export async function addCandidate(ctx: IntegrationContext, f: ResultsJob, spec: CandidateSpec) {
  const candidate = await createCandidate(ctx.prisma, {
    orgId: f.org.id,
    firstName: spec.firstName,
    lastName: spec.lastName,
    email:
      spec.email ??
      `${spec.firstName}.${spec.lastName}.${Math.random().toString(36).slice(2, 7)}@example.com`.toLowerCase(),
  });
  const application = await createApplication(ctx.prisma, {
    orgId: f.org.id,
    jobId: f.job.id,
    candidateId: candidate.id,
    status: spec.status ?? (spec.scores ? 'EVALUATED' : 'COMPLETED'),
  });
  if (spec.sessionStatus === null)
    return { candidate, application, session: null, evaluation: null };

  // In the past, so records the test creates afterwards are newer.
  const endedAt = spec.endedAt ?? new Date(Date.now() - 10 * 60_000);
  const session = await createInterviewSession(ctx.prisma, {
    orgId: f.org.id,
    applicationId: application.id,
    templateId: f.template.id,
    status: spec.sessionStatus ?? 'COMPLETED',
  });
  const messages = [
    { role: 'INTERVIEWER' as const, content: 'Tell me about a slow query you fixed.' },
    {
      role: 'CANDIDATE' as const,
      content: `${spec.firstName} here: I added a composite index and the report went from 40 s to 300 ms.`,
    },
    { role: 'INTERVIEWER' as const, content: 'Thank you, the interview is complete.' },
  ];
  await ctx.prisma.sessionMessage.createMany({
    data: messages.map((m, i) => ({ sessionId: session.id, seq: i + 1, ...m })),
  });
  const createdMessages = await ctx.prisma.sessionMessage.findMany({
    where: { sessionId: session.id },
    orderBy: { seq: 'asc' },
  });
  await ctx.prisma.interviewSession.update({
    where: { id: session.id },
    data: {
      nextSeq: 4,
      startedAt: new Date(endedAt.getTime() - 20 * 60_000),
      endedAt: spec.sessionStatus === 'ACTIVE' ? null : endedAt,
      elapsedSeconds: 1200,
      endReason: spec.sessionStatus === 'ACTIVE' ? null : 'QUESTIONS_EXHAUSTED',
    },
  });

  if (!spec.scores) return { candidate, application, session, evaluation: null };

  const answer = createdMessages[1]!;
  const skillList = (['pg', 'node', 'comms'] as const).map((key) => ({
    key,
    skill: f.skills[key],
    score: spec.scores![key],
  }));
  const agg = aggregateScores(
    skillList.map((s) => ({ weight: s.skill.weight, mustHave: s.skill.mustHave, score: s.score })),
  );
  const evaluation = await ctx.prisma.evaluation.create({
    data: {
      orgId: f.org.id,
      applicationId: application.id,
      sessionId: session.id,
      status: 'COMPLETED',
      overallScore: agg.overallScore,
      aiOverallScore: agg.overallScore,
      recommendation: agg.recommendation as Recommendation | null,
      aiRecommendation: agg.recommendation as Recommendation | null,
      insufficientData: agg.insufficientData,
      summary: `${spec.firstName} gave concrete database examples.`,
      strengths: ['Measured query tuning'],
      concerns: ['Little detail on service reliability'],
      modelVersion: 'internal-model-id-should-not-leak',
      promptVersion: 'skill-score@v1 evaluation-summary@v1',
      startedAt: endedAt,
      completedAt: new Date(endedAt.getTime() + 60_000),
      skillScores: {
        create: skillList.map((s) => ({
          skillId: s.skill.id,
          skillName: s.skill.name,
          weight: s.skill.weight,
          mustHave: s.skill.mustHave,
          score: s.score,
          aiScore: s.score,
          confidence: s.score === null ? null : ('HIGH' as const),
          rationale:
            s.score === null ? 'NOT_ENOUGH_EVIDENCE' : `Scored ${s.score} on ${s.skill.name}.`,
          evidence:
            s.score === null
              ? []
              : [{ messageId: answer.id, seq: answer.seq, quote: 'I added a composite index' }],
        })),
      },
    },
    include: { skillScores: true },
  });
  return { candidate, application, session, evaluation };
}
