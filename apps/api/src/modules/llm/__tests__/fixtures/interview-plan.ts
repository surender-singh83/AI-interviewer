import type { InterviewPlanInput, InterviewPlanOutput } from '../../prompts/interview-plan/v1';

// Fixtures for the interview-plan prompt (F08-S2). Made-up demo job, no real data. Reused by the
// generation service tests (F08-S3) to script the fake LLM.

export const interviewPlanInput: InterviewPlanInput = {
  title: 'Senior Backend Engineer',
  seniority: 'SENIOR',
  descriptionText:
    'Build and run Node.js/TypeScript APIs on PostgreSQL. Own system design, code review and ' +
    'production reliability for a multi-tenant SaaS.',
  skills: [
    { key: 'S1', name: 'TypeScript', category: 'TECHNICAL', weight: 5, mustHave: true },
    { key: 'S2', name: 'PostgreSQL', category: 'TECHNICAL', weight: 4, mustHave: true },
    { key: 'S3', name: 'System design', category: 'TECHNICAL', weight: 4, mustHave: false },
    { key: 'S4', name: 'Communication', category: 'BEHAVIORAL', weight: 3, mustHave: false },
  ],
  settings: {
    durationMinutes: 30,
    maxQuestions: 8,
    difficulty: 'MEDIUM',
    language: 'en',
    allowFollowUps: true,
  },
};

const q = (text: string, difficulty: 'EASY' | 'MEDIUM' | 'HARD' = 'MEDIUM') => ({
  text,
  intent: `Find out how the candidate approaches: ${text.slice(0, 60)}`,
  difficulty,
  expectedSignals: ['Gives a concrete example', 'Explains trade-offs'],
  followUpHints: ['Ask what they would do differently'],
});

/** A well-formed answer: 3 + 9 + 7 + 7 + 4 = 30 minutes, 7 questions, every skill covered. */
export const interviewPlanOutput: InterviewPlanOutput = {
  sections: [
    {
      skillKey: null,
      title: 'Warm-up',
      timeBudgetMinutes: 3,
      questions: [q('Tell me about a backend system you worked on recently.', 'EASY')],
    },
    {
      skillKey: 'S1',
      title: 'TypeScript',
      timeBudgetMinutes: 9,
      questions: [
        q('How do you model API request and response types so they stay in sync with validation?'),
        q('Describe a time the type system caught a bug that tests would have missed.', 'HARD'),
      ],
    },
    {
      skillKey: 'S2',
      title: 'PostgreSQL',
      timeBudgetMinutes: 7,
      questions: [
        q('Walk me through how you diagnosed a slow query in production.'),
        q('How would you add a NOT NULL column to a large, busy table safely?', 'HARD'),
      ],
    },
    {
      skillKey: 'S3',
      title: 'System design',
      timeBudgetMinutes: 7,
      questions: [q('How would you isolate tenants in a shared multi-tenant database?', 'HARD')],
    },
    {
      skillKey: 'S4',
      title: 'Communication',
      timeBudgetMinutes: 4,
      questions: [q('Tell me about a code review where you and the author disagreed.')],
    },
  ],
  rubric: (['S1', 'S2', 'S3', 'S4'] as const).map((skillKey) => ({
    skillKey,
    description: `Depth of practical experience for ${skillKey}`,
    level1: 'Vague or textbook answers without real examples.',
    level3: 'Solid examples with some trade-offs discussed.',
    level5: 'Rich, specific examples; weighs trade-offs and failure modes unprompted.',
  })),
};

/** Breaks the schema in several ways: bad skill key, empty section, repeated rubric skill. */
export const malformedInterviewPlanOutput = {
  sections: [{ skillKey: 'TypeScript', title: 'TypeScript', timeBudgetMinutes: 10, questions: [] }],
  rubric: [interviewPlanOutput.rubric[0], interviewPlanOutput.rubric[0]],
};
