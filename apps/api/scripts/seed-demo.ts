/**
 * F11-S11 — demo data for the recruiter dashboard, results and reports. One command:
 *
 *   pnpm demo:seed            (from the repo root; = pnpm --filter api db:seed)
 *
 * Applies pending migrations, then (re)creates a separate demo organisation with three staff
 * accounts, four jobs and fictional candidates at every pipeline stage: finished interviews with
 * transcripts, evaluations (scores computed by the real aggregation code, evidence quoted from
 * the transcript), an override, decisions and notes. Running it again replaces the demo
 * organisation and nothing else. Every person is invented (…@example.com). Never runs with
 * NODE_ENV=production.
 *
 * Sign-in password: SEED_DEMO_PASSWORD if set, otherwise the printed local default.
 */
/* eslint-disable no-console -- CLI script: printing results is its job */
import { randomUUID } from 'node:crypto';
import { loadEnvFile } from 'node:process';

import type { Recommendation } from '@aiinterviewer/shared';

import { hashPassword } from '../src/lib/password';
import { createPrismaClient } from '../src/lib/prisma';
import { aggregateScores } from '../src/modules/evaluations/evaluation.aggregate';

try {
  loadEnvFile('.env');
} catch {
  // No .env file: rely on the real environment.
}

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data with NODE_ENV=production.');
  process.exit(1);
}
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is not set. Copy apps/api/.env.example to apps/api/.env.');
  process.exit(1);
}

const ORG_NAME = 'Northwind Demo';
const STAFF = [
  { email: 'demo.admin@example.com', name: 'Alex Admin', role: 'ADMIN' as const },
  { email: 'demo.recruiter@example.com', name: 'Riley Recruiter', role: 'RECRUITER' as const },
  { email: 'demo.viewer@example.com', name: 'Morgan Manager', role: 'VIEWER' as const },
];
const PASSWORD = process.env.SEED_DEMO_PASSWORD ?? 'demo-password-2026';

const prisma = createPrismaClient(databaseUrl);
const now = Date.now();
const daysAgo = (d: number, minutes = 0) => new Date(now - d * 86_400_000 + minutes * 60_000);

// --- Content -------------------------------------------------------------------------------

type Category = 'TECHNICAL' | 'BEHAVIORAL' | 'DOMAIN';
interface SkillDef {
  name: string;
  weight: number;
  mustHave?: boolean;
  category?: Category;
  question: string;
  /** Answers by quality: index 0 = weak (scores 1-2), 1 = solid (3), 2 = strong (4-5). */
  answers: [string, string, string];
}

const BACKEND_SKILLS: SkillDef[] = [
  {
    name: 'PostgreSQL',
    weight: 5,
    mustHave: true,
    question: 'Tell me about a slow query you diagnosed and fixed. What did you look at first?',
    answers: [
      'I usually ask the DBA when a query is slow. I think we added an index once and it helped a bit.',
      'A dashboard query took several seconds. I ran EXPLAIN, saw a sequential scan on orders and added an index on customer_id, which brought it under a second.',
      'Our billing report took 40 seconds. I ran EXPLAIN ANALYZE, found a sequential scan plus a sort spilling to disk, added a composite index on account_id and issued_at, and raised work_mem for that role; it dropped to 300 ms and I added a regression check on the plan.',
    ],
  },
  {
    name: 'Node.js',
    weight: 4,
    question: 'How do you keep a Node.js service reliable when a downstream dependency gets slow?',
    answers: [
      'I would restart the service if it gets slow. Node is single threaded so there is not much else to do.',
      'We set timeouts on outbound HTTP calls and retried failed requests a couple of times with a delay.',
      'We put a timeout on every outbound call, used a circuit breaker for the payment provider, and capped concurrency with a queue so the event loop stayed responsive; we watched p99 latency and event-loop lag in Grafana.',
    ],
  },
  {
    name: 'System design',
    weight: 3,
    question: 'How would you design a service that sends millions of notification emails a day?',
    answers: [
      'I would write a loop that sends all the emails from one server at night.',
      'I would put the messages on a queue and have several workers send them, with retries when the provider fails.',
      'Producers write to a durable queue partitioned by tenant; stateless workers send with idempotency keys and per-provider rate limits, failures go to a dead-letter queue, and we track delivery events to suppress bounces.',
    ],
  },
  {
    name: 'Communication',
    weight: 2,
    category: 'BEHAVIORAL',
    question:
      'Describe a time you had to explain a technical trade-off to a non-technical stakeholder.',
    answers: [
      'I mostly work with engineers, so I have not really needed to explain things to others.',
      'I explained to our product manager why a feature would take longer because of a database migration, and we agreed to move the date.',
      'Our sales lead wanted real-time reports. I showed two options with cost and delivery dates side by side, explained the freshness trade-off with a concrete example, and we shipped hourly updates first, which met the customer need.',
    ],
  },
];

const DESIGN_SKILLS: SkillDef[] = [
  {
    name: 'UX research',
    weight: 5,
    mustHave: true,
    question: 'Walk me through how you validated a design decision with users.',
    answers: [
      'I show the design to my team and if they like it we go ahead.',
      'I ran five usability tests on the checkout prototype and changed the address form after three people got stuck.',
      'I ran moderated tests with eight customers across two segments, coded the sessions, found that the address step caused most drop-offs, and the redesign cut checkout abandonment by 12 percent in the A/B test.',
    ],
  },
  {
    name: 'Interaction design',
    weight: 4,
    question: 'How do you decide what happens when a user makes an error in a form?',
    answers: [
      'I show a red message at the top of the page when something is wrong.',
      'I validate fields when the user leaves them and show the message next to the field.',
      'I prevent errors first with input masks and sensible defaults, validate inline after the user leaves a field, keep messages specific and next to the field, and move focus to the first error on submit for screen-reader users.',
    ],
  },
  {
    name: 'Collaboration',
    weight: 3,
    category: 'BEHAVIORAL',
    question: 'Tell me about a disagreement with an engineer about a design and how it ended.',
    answers: [
      'Engineers sometimes change my designs. I let them, it is their code.',
      'An engineer said an animation was too costly. We agreed on a simpler version.',
      'An engineer pushed back on a custom date picker. We paired for an hour, found the native control met the accessibility needs, and I adjusted the visuals; it shipped a sprint earlier.',
    ],
  },
];

interface CandidateDef {
  first: string;
  last: string;
  /** Per skill, in job skill order: 1-5 or null (insufficient data). */
  scores?: (number | null)[];
  stage:
    | 'NEW'
    | 'INVITED'
    | 'IN_PROGRESS'
    | 'EVALUATED'
    | 'COMPLETED_FAILED'
    | 'ADVANCED'
    | 'REJECTED'
    | 'HOLD';
  daysAgo: number;
  events?: ('TAB_HIDDEN' | 'PASTE' | 'RECONNECT')[];
  note?: string;
  decisionNote?: string;
}

const BACKEND_CANDIDATES: CandidateDef[] = [
  {
    first: 'Ada',
    last: 'Lindqvist',
    scores: [5, 4, 4, 4],
    stage: 'EVALUATED',
    daysAgo: 1,
    note: 'Excellent depth on query tuning; worth a system design round.',
  },
  {
    first: 'Bilal',
    last: 'Haddad',
    scores: [4, 5, 3, 3],
    stage: 'EVALUATED',
    daysAgo: 2,
    events: ['TAB_HIDDEN', 'TAB_HIDDEN'],
  },
  {
    first: 'Chen',
    last: 'Wei',
    scores: [2, 3, 3, 4],
    stage: 'EVALUATED',
    daysAgo: 2,
    events: ['PASTE'],
  },
  { first: 'Dana', last: 'Okafor', scores: [3, 3, null, 2], stage: 'EVALUATED', daysAgo: 3 },
  {
    first: 'Elif',
    last: 'Kaya',
    scores: [4, 4, 5, 5],
    stage: 'ADVANCED',
    daysAgo: 6,
    decisionNote: 'Strong across the board. Move to the on-site loop.',
  },
  {
    first: 'Felix',
    last: 'Moreau',
    scores: [1, 2, 2, 3],
    stage: 'REJECTED',
    daysAgo: 7,
    decisionNote: 'Must-have PostgreSQL experience not shown.',
  },
  {
    first: 'Grace',
    last: 'Mensah',
    scores: [3, 4, 3, 3],
    stage: 'HOLD',
    daysAgo: 4,
    decisionNote: 'Waiting for the second panel before deciding.',
  },
  { first: 'Hiro', last: 'Tanaka', stage: 'COMPLETED_FAILED', daysAgo: 1 },
  { first: 'Isla', last: 'Novak', stage: 'IN_PROGRESS', daysAgo: 0 },
  { first: 'Jonas', last: 'Berg', stage: 'INVITED', daysAgo: 2 },
  { first: 'Kemi', last: 'Adeyemi', stage: 'NEW', daysAgo: 1 },
];

const DESIGN_CANDIDATES: CandidateDef[] = [
  { first: 'Lena', last: 'Fischer', scores: [5, 4, 4], stage: 'EVALUATED', daysAgo: 1 },
  { first: 'Mateo', last: 'Rossi', scores: [3, 3, 4], stage: 'EVALUATED', daysAgo: 3 },
  {
    first: 'Nora',
    last: 'Byrne',
    scores: [2, 4, 3],
    stage: 'EVALUATED',
    daysAgo: 5,
    events: ['RECONNECT'],
  },
  { first: 'Omar', last: 'Sayed', stage: 'INVITED', daysAgo: 1 },
];

/** "a", "a and b", "a, b and c". */
const listOf = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

// --- Builders ------------------------------------------------------------------------------

const answerFor = (skill: SkillDef, score: number | null) =>
  score === null ? null : skill.answers[score <= 2 ? 0 : score === 3 ? 1 : 2];

/** A verified evidence quote: the answer's first clause (always a substring of the message). */
const quoteOf = (answer: string) => answer.split(/[.;,]/)[0]!.trim();

const RATIONALE: Record<number, string> = {
  1: 'No concrete example; the answer does not show working knowledge of the skill.',
  2: 'A general answer with little detail and no measurable outcome.',
  3: 'A relevant, concrete example with some reasoning, but limited depth on trade-offs.',
  4: 'A detailed example with clear reasoning and a measured result.',
  5: 'A detailed example with trade-offs, measurement and follow-up to prevent regressions.',
};

async function createJobWithTemplate(
  orgId: string,
  createdById: string,
  def: {
    title: string;
    department: string;
    skills: SkillDef[];
    status: 'OPEN' | 'CLOSED';
    approved: boolean;
  },
) {
  const job = await prisma.job.create({
    data: {
      orgId,
      createdById,
      title: def.title,
      department: def.department,
      location: 'Remote (EU)',
      seniority: 'SENIOR',
      status: def.status,
      descriptionText: `We are hiring a ${def.title} to join the ${def.department} team. Demo job description.`,
      settings: { create: { durationMinutes: 30, maxQuestions: 8 } },
      skills: {
        create: def.skills.map((s, position) => ({
          name: s.name,
          category: s.category ?? 'TECHNICAL',
          weight: s.weight,
          mustHave: s.mustHave ?? false,
          position,
        })),
      },
    },
    include: { skills: { orderBy: { position: 'asc' } } },
  });
  if (!def.approved) return { job, template: null, questions: [] as { id: string }[] };

  const template = await prisma.interviewTemplate.create({
    data: {
      orgId,
      jobId: job.id,
      version: 1,
      status: 'APPROVED',
      createdById,
      approvedById: createdById,
      approvedAt: daysAgo(14),
      sections: {
        create: def.skills.map((s, i) => ({
          order: i + 1,
          title: s.name,
          skillId: job.skills[i]!.id,
          skillName: s.name,
          timeBudgetMinutes: 7,
          questions: {
            create: [
              {
                order: 1,
                text: s.question,
                intent: `Depth of practical ${s.name} experience.`,
                difficulty: 'MEDIUM' as const,
                expectedSignals: [
                  'A concrete example',
                  'Reasoning about trade-offs',
                  'A measured result',
                ],
                followUpHints: ['Ask what they would do differently.'],
              },
            ],
          },
        })),
      },
      rubric: {
        create: def.skills.map((s, i) => ({
          skillId: job.skills[i]!.id,
          skillName: s.name,
          description: `Practical ${s.name} experience at a senior level.`,
          level1: 'No concrete example.',
          level3: 'A relevant example with some reasoning.',
          level5: 'A detailed example with trade-offs and measurement.',
          weight: s.weight,
        })),
      },
    },
    include: { sections: { orderBy: { order: 'asc' }, include: { questions: true } } },
  });
  return { job, template, questions: template.sections.map((s) => s.questions[0]!) };
}

type JobBundle = Awaited<ReturnType<typeof createJobWithTemplate>>;

async function addCandidate(
  orgId: string,
  staff: { recruiter: { id: string }; admin: { id: string } },
  bundle: JobBundle,
  skills: SkillDef[],
  c: CandidateDef,
) {
  const candidate = await prisma.candidate.create({
    data: {
      orgId,
      firstName: c.first,
      lastName: c.last,
      email: `${c.first}.${c.last}@example.com`.toLowerCase(),
    },
  });
  const finished = !['NEW', 'INVITED', 'IN_PROGRESS'].includes(c.stage);
  const status =
    c.stage === 'COMPLETED_FAILED'
      ? 'COMPLETED'
      : c.stage === 'HOLD'
        ? 'EVALUATED'
        : (c.stage as 'NEW' | 'INVITED' | 'IN_PROGRESS' | 'EVALUATED' | 'ADVANCED' | 'REJECTED');
  const application = await prisma.application.create({
    data: {
      orgId,
      jobId: bundle.job.id,
      candidateId: candidate.id,
      status,
      createdAt: daysAgo(c.daysAgo + 3),
    },
  });
  if (c.stage === 'NEW' || !bundle.template) return;

  const invite = await prisma.interviewInvite.create({
    data: {
      applicationId: application.id,
      // Random hash of no real token: the link cannot be opened (demo data only).
      tokenHash: `seed-${randomUUID()}`,
      expiresAt: daysAgo(c.daysAgo - 7),
      sentAt: daysAgo(c.daysAgo + 2),
      sentById: staff.recruiter.id,
      usedAt: c.stage === 'INVITED' ? null : daysAgo(c.daysAgo, -40),
    },
  });
  if (c.stage === 'INVITED') return;

  const start = daysAgo(c.daysAgo, -30);
  const session = await prisma.interviewSession.create({
    data: {
      orgId,
      applicationId: application.id,
      inviteId: invite.id,
      templateId: bundle.template.id,
      status: finished ? 'COMPLETED' : 'ACTIVE',
      durationMinutes: 30,
      allowFollowUps: true,
      startedAt: start,
      endedAt: finished ? daysAgo(c.daysAgo, -8) : null,
      endReason: finished ? 'QUESTIONS_EXHAUSTED' : null,
      elapsedSeconds: finished ? 22 * 60 : 6 * 60,
      activeSince: finished ? null : new Date(),
      lastActivityAt: finished ? daysAgo(c.daysAgo, -8) : new Date(),
      // Seeded evaluations exist already: keep the timer sweep from queueing new ones.
      evaluationQueuedAt: finished ? daysAgo(c.daysAgo, -8) : null,
    },
  });

  // Transcript: intro, then one question and answer per skill (fewer when still in progress).
  const scores = c.scores ?? skills.map((_, i) => (i % 2 === 0 ? 4 : 3));
  const messages: { role: 'INTERVIEWER' | 'CANDIDATE'; content: string; q: string | null }[] = [
    {
      role: 'INTERVIEWER',
      content: `Hi ${c.first}, thanks for joining. This interview takes about 30 minutes and has one question per skill. Ready when you are.`,
      q: null,
    },
    { role: 'CANDIDATE', content: 'Hi, yes, I am ready.', q: null },
  ];
  const askedSkills = finished ? skills : skills.slice(0, 2);
  askedSkills.forEach((s, i) => {
    const q = bundle.questions[i]!.id;
    messages.push({ role: 'INTERVIEWER', content: s.question, q });
    const answer = answerFor(s, scores[i] ?? null);
    messages.push({
      role: 'CANDIDATE',
      content: answer ?? 'Sorry, I do not have experience with that, so I would rather skip it.',
      q,
    });
  });
  if (finished) {
    messages.push({
      role: 'INTERVIEWER',
      content: 'Thank you, that is the end of the interview. The team will be in touch.',
      q: null,
    });
  }
  await prisma.sessionMessage.createMany({
    data: messages.map((m, i) => ({
      sessionId: session.id,
      seq: i + 1,
      role: m.role,
      content: m.content,
      templateQuestionId: m.q,
      createdAt: new Date(start.getTime() + i * 90_000),
    })),
  });
  await prisma.interviewSession.update({
    where: { id: session.id },
    data: { nextSeq: messages.length + 1 },
  });
  if (c.events?.length) {
    await prisma.sessionEvent.createMany({
      data: c.events.flatMap((type, i) => {
        const at = new Date(start.getTime() + (i + 3) * 120_000);
        const rows: {
          sessionId: string;
          type: typeof type | 'TAB_VISIBLE';
          payload: object;
          createdAt: Date;
        }[] = [
          {
            sessionId: session.id,
            type,
            payload: type === 'PASTE' ? { chars: 180 } : {},
            createdAt: at,
          },
        ];
        if (type === 'TAB_HIDDEN') {
          rows.push({
            sessionId: session.id,
            type: 'TAB_VISIBLE',
            payload: {},
            createdAt: new Date(at.getTime() + 20_000),
          });
        }
        return rows;
      }),
    });
  }
  if (!finished) return;

  const stored = await prisma.sessionMessage.findMany({
    where: { sessionId: session.id, role: 'CANDIDATE' },
    orderBy: { seq: 'asc' },
  });
  const completedAt = daysAgo(c.daysAgo, -6);

  if (c.stage === 'COMPLETED_FAILED') {
    await prisma.evaluation.create({
      data: {
        orgId,
        applicationId: application.id,
        sessionId: session.id,
        status: 'FAILED',
        errorCode: 'AI_UNAVAILABLE',
        startedAt: completedAt,
        completedAt,
      },
    });
    return;
  }

  const agg = aggregateScores(
    bundle.job.skills.map((s, i) => ({
      weight: s.weight,
      mustHave: s.mustHave,
      score: scores[i] ?? null,
    })),
  );
  const strong = skills.filter((_, i) => (scores[i] ?? 0) >= 4).map((s) => s.name);
  const weak = skills
    .filter((_, i) => scores[i] === null || (scores[i] ?? 5) <= 2)
    .map((s) => s.name);
  const evaluation = await prisma.evaluation.create({
    data: {
      orgId,
      applicationId: application.id,
      sessionId: session.id,
      status: 'COMPLETED',
      overallScore: agg.overallScore,
      aiOverallScore: agg.overallScore,
      recommendation: agg.recommendation as Recommendation | null,
      aiRecommendation: agg.recommendation as Recommendation | null,
      insufficientData: agg.insufficientData,
      summary: `${c.first} answered every question${strong.length ? `, with the most depth in ${listOf(strong)}` : ''}.${
        weak.length ? ` Answers on ${listOf(weak)} were thin.` : ''
      }`,
      strengths: strong.map((s) => `Concrete, measured examples in ${s}`),
      concerns: weak.map((s) => `Little evidence of ${s} experience`),
      modelVersion: 'demo',
      promptVersion: 'skill-score@v1 evaluation-summary@v1',
      startedAt: daysAgo(c.daysAgo, -7),
      completedAt,
      skillScores: {
        create: bundle.job.skills.map((s, i) => {
          const score = scores[i] ?? null;
          const answer = stored[i + 1]; // stored[0] is "Hi, yes, I am ready."
          return {
            skillId: s.id,
            skillName: s.name,
            weight: s.weight,
            mustHave: s.mustHave,
            score,
            aiScore: score,
            confidence:
              score === null ? null : score >= 4 ? ('HIGH' as const) : ('MEDIUM' as const),
            rationale: score === null ? 'NOT_ENOUGH_EVIDENCE' : RATIONALE[score]!,
            evidence:
              score === null || !answer
                ? []
                : [{ messageId: answer.id, seq: answer.seq, quote: quoteOf(answer.content) }],
          };
        }),
      },
    },
    include: { skillScores: { orderBy: { weight: 'desc' } } },
  });

  if (c.note) {
    await prisma.reviewNote.create({
      data: {
        orgId,
        applicationId: application.id,
        authorId: staff.recruiter.id,
        body: c.note,
        createdAt: completedAt,
      },
    });
  }
  const decision =
    c.stage === 'ADVANCED'
      ? 'ADVANCE'
      : c.stage === 'REJECTED'
        ? 'REJECT'
        : c.stage === 'HOLD'
          ? 'HOLD'
          : null;
  if (decision) {
    await prisma.applicationDecision.create({
      data: {
        orgId,
        applicationId: application.id,
        decision,
        note: c.decisionNote ?? null,
        decidedById: staff.recruiter.id,
        createdAt: daysAgo(c.daysAgo - 1),
      },
    });
  }
  return evaluation;
}

// --- Main ----------------------------------------------------------------------------------

async function main() {
  // Replace an earlier demo organisation (found through its staff accounts).
  const previous = await prisma.user.findMany({
    where: { email: { in: STAFF.map((s) => s.email) } },
    select: { orgId: true },
  });
  // Audit rows reference users with NO ACTION, which Postgres checks before the cascade from the
  // organisation reaches them: delete them first, then the organisation (everything else cascades).
  for (const orgId of new Set(previous.map((p) => p.orgId))) {
    await prisma.$transaction([
      prisma.scoreOverride.deleteMany({ where: { user: { orgId } } }),
      prisma.applicationDecision.deleteMany({ where: { orgId } }),
      prisma.reviewNote.deleteMany({ where: { orgId } }),
      prisma.organization.delete({ where: { id: orgId } }),
    ]);
  }

  const passwordHash = await hashPassword(PASSWORD);
  const org = await prisma.organization.create({ data: { name: ORG_NAME } });
  const [admin, recruiter] = await Promise.all(
    STAFF.map((s) => prisma.user.create({ data: { orgId: org.id, passwordHash, ...s } })),
  );
  const staff = { admin: admin!, recruiter: recruiter! };

  const backend = await createJobWithTemplate(org.id, staff.recruiter.id, {
    title: 'Senior Backend Engineer',
    department: 'Platform',
    skills: BACKEND_SKILLS,
    status: 'OPEN',
    approved: true,
  });
  const design = await createJobWithTemplate(org.id, staff.recruiter.id, {
    title: 'Senior Product Designer',
    department: 'Design',
    skills: DESIGN_SKILLS,
    status: 'OPEN',
    approved: true,
  });
  await createJobWithTemplate(org.id, staff.recruiter.id, {
    title: 'Data Analyst',
    department: 'Finance',
    skills: [{ ...BACKEND_SKILLS[0]!, mustHave: false, weight: 4 }, BACKEND_SKILLS[3]!],
    status: 'OPEN',
    approved: false,
  });

  const evaluations = [];
  for (const c of BACKEND_CANDIDATES)
    evaluations.push(await addCandidate(org.id, staff, backend, BACKEND_SKILLS, c));
  for (const c of DESIGN_CANDIDATES)
    evaluations.push(await addCandidate(org.id, staff, design, DESIGN_SKILLS, c));

  // One reviewer override (audited), with the overall score recomputed in code like the API does.
  const chen = evaluations[2];
  if (chen) {
    const target = chen.skillScores.find((s) => s.skillName === 'PostgreSQL')!;
    await prisma.scoreOverride.create({
      data: {
        skillScoreId: target.id,
        userId: staff.recruiter.id,
        oldScore: target.score,
        newScore: 3,
        reason: 'The follow-up answer showed working knowledge of EXPLAIN; 2 is too harsh.',
      },
    });
    await prisma.skillScore.update({ where: { id: target.id }, data: { score: 3 } });
    const agg = aggregateScores(
      chen.skillScores.map((s) => ({
        weight: s.weight,
        mustHave: s.mustHave,
        score: s.id === target.id ? 3 : s.score,
      })),
    );
    await prisma.evaluation.update({
      where: { id: chen.id },
      data: {
        overallScore: agg.overallScore,
        recommendation: agg.recommendation as Recommendation | null,
        insufficientData: agg.insufficientData,
      },
    });
  }

  const counts = await prisma.application.groupBy({
    by: ['status'],
    where: { orgId: org.id },
    _count: { _all: true },
  });
  console.log(`\nDemo organisation "${ORG_NAME}" is ready.`);
  console.log(`  ${counts.map((c) => `${c.status}: ${c._count._all}`).join(', ')}`);
  console.log('\nSign in at http://localhost:3000/login with any of:');
  for (const s of STAFF) console.log(`  ${s.email.padEnd(28)} ${s.role}`);
  console.log(
    process.env.SEED_DEMO_PASSWORD
      ? '  Password: the value of SEED_DEMO_PASSWORD'
      : `  Password: ${PASSWORD}   (local demo only; set SEED_DEMO_PASSWORD to choose another)`,
  );
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
