import type {
  RubricForScoring,
  SectionForScoring,
  TranscriptMessage,
} from '../evaluation.segments';

// F10 fixtures: a small, made-up interview (demo data only, no real people). Two skills with
// one section each; the second skill's question was never reached.

export const SKILL_PG = '00000000-0000-4000-8000-00000000a001';
export const SKILL_NODE = '00000000-0000-4000-8000-00000000a002';

export const RUBRIC: RubricForScoring[] = [
  {
    id: '00000000-0000-4000-8000-00000000c001',
    skillId: SKILL_PG,
    skillName: 'PostgreSQL',
    description: 'Hands-on PostgreSQL experience.',
    level1: 'No concrete example.',
    level3: 'A relevant example with some reasoning.',
    level5: 'A detailed example with trade-offs and measurement.',
    weight: 5,
    mustHave: true,
  },
  {
    id: '00000000-0000-4000-8000-00000000c002',
    skillId: SKILL_NODE,
    skillName: 'Node.js',
    description: 'Running Node.js services.',
    level1: 'No production experience.',
    level3: 'Ran a service with basic reliability.',
    level5: 'Designed for load with clear reliability practices.',
    weight: 3,
    mustHave: false,
  },
];

export const Q_PG_1 = '00000000-0000-4000-8000-00000000d001';
export const Q_PG_2 = '00000000-0000-4000-8000-00000000d002';
export const Q_NODE_1 = '00000000-0000-4000-8000-00000000d003';

export const SECTIONS: SectionForScoring[] = [
  {
    id: '00000000-0000-4000-8000-00000000e002',
    order: 2,
    skillId: SKILL_NODE,
    skillName: 'Node.js',
    questions: [
      {
        id: Q_NODE_1,
        order: 1,
        text: 'How do you keep a Node.js service reliable?',
        intent: 'Production experience.',
        expectedSignals: ['Timeouts'],
      },
    ],
  },
  {
    id: '00000000-0000-4000-8000-00000000e001',
    order: 1,
    skillId: SKILL_PG,
    skillName: 'PostgreSQL',
    questions: [
      {
        id: Q_PG_2,
        order: 2,
        text: 'How would you fix a slow query?',
        intent: 'Diagnosis.',
        expectedSignals: ['EXPLAIN'],
      },
      {
        id: Q_PG_1,
        order: 1,
        text: 'Describe recent PostgreSQL work.',
        intent: 'Depth.',
        expectedSignals: ['Concrete example'],
      },
    ],
  },
];

let n = 0;
const msg = (
  seq: number,
  role: TranscriptMessage['role'],
  content: string,
  templateQuestionId: string | null,
): TranscriptMessage => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  seq,
  role,
  content,
  templateQuestionId,
});

export const PG_ANSWER =
  'Our billing report took 40 seconds. I ran EXPLAIN ANALYZE, found a sequential scan, and added a composite index on account_id and issued_at; it dropped to 300 ms.';

export const MESSAGES: TranscriptMessage[] = [
  msg(1, 'INTERVIEWER', 'Hello and welcome. Describe recent PostgreSQL work.', Q_PG_1),
  msg(2, 'CANDIDATE', PG_ANSWER, Q_PG_1),
  msg(3, 'INTERVIEWER', 'How did you measure it?', Q_PG_1),
  msg(4, 'CANDIDATE', 'We compared p95 latency in our APM before and after the change.', Q_PG_1),
  msg(5, 'SYSTEM', 'Reconnected.', null),
  msg(6, 'INTERVIEWER', 'How would you fix a slow query?', Q_PG_2),
  msg(7, 'CANDIDATE', 'I would check the plan with EXPLAIN first.', Q_PG_2),
  msg(8, 'INTERVIEWER', 'Thank you, that is the end of the interview.', null),
];
