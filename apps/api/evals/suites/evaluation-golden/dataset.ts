// F10-S9 — golden transcripts for the evaluation pipeline. Made-up candidates and answers only
// (no real people). Each skill carries the score range a human reviewer would expect, or null when
// the interview gave too little to score it.
//
// LABELS ARE A DRAFT: written while building the harness, not by hiring experts. Before treating
// the agreement number as meaningful, have a recruiter or hiring manager review and correct them
// (open question in F10 §8: who provides the human labels).

export interface EvalSkill {
  key: string;
  name: string;
  weight: number;
  mustHave: boolean;
  description: string;
  level1: string;
  level3: string;
  level5: string;
  question: { text: string; intent: string; expectedSignals: string[] };
}

export interface EvalTurn {
  /** The skill whose question this message is about; null for intro and closing. */
  skill: string | null;
  role: 'INTERVIEWER' | 'CANDIDATE';
  text: string;
}

export interface GoldenCase {
  id: string;
  purpose: string;
  job: { title: string; seniority: 'JUNIOR' | 'MID' | 'SENIOR' | 'LEAD' };
  skills: EvalSkill[];
  turns: EvalTurn[];
  /** Expected score range per skill key; null = insufficient data expected. */
  labels: Record<string, { min: number; max: number } | null>;
}

// ---- Skills ---------------------------------------------------------------------------------

const PG: EvalSkill = {
  key: 'pg',
  name: 'PostgreSQL',
  weight: 5,
  mustHave: true,
  description: 'Hands-on PostgreSQL: schema design, indexing and query performance.',
  level1: 'No concrete example; generic or incorrect statements about databases.',
  level3: 'A relevant example with sound reasoning, but little depth on trade-offs or measurement.',
  level5: 'A detailed, recent example with clear decisions, trade-offs, measurement and lessons.',
  question: {
    text: 'Describe a recent piece of work where you relied on PostgreSQL. What problem did it solve, and what trade-offs did you make?',
    intent: 'Depth and recency of hands-on PostgreSQL experience.',
    expectedSignals: [
      'Concrete recent example',
      'Indexing or query-plan reasoning',
      'Measured outcome',
    ],
  },
};

const API: EvalSkill = {
  key: 'api',
  name: 'API design',
  weight: 4,
  mustHave: false,
  description: 'Designing HTTP APIs that are consistent, evolvable and safe to use.',
  level1: 'Cannot describe design choices beyond naming a technology.',
  level3:
    'Describes reasonable conventions (resources, status codes, validation) with some reasoning.',
  level5:
    'Explains versioning, idempotency, pagination, error contracts and backward compatibility with examples.',
  question: {
    text: 'How do you design an HTTP API so that clients do not break when it changes?',
    intent: 'Understanding of API evolution and contracts.',
    expectedSignals: [
      'Versioning or additive changes',
      'Clear error contract',
      'Deprecation process',
    ],
  },
};

const COLLAB: EvalSkill = {
  key: 'collab',
  name: 'Collaboration',
  weight: 3,
  mustHave: false,
  description: 'Working with others: disagreement, feedback and shared ownership.',
  level1: 'No example, or blames others.',
  level3: 'A relevant example of working through a disagreement, own role somewhat clear.',
  level5:
    'A specific example showing listening, a clear own role, a constructive outcome and reflection.',
  question: {
    text: 'Tell me about a time you disagreed with a teammate about a technical decision. What happened?',
    intent: 'How the candidate handles disagreement and collaboration.',
    expectedSignals: ['Specific situation', 'Own role and actions', 'Outcome and reflection'],
  },
};

const EMPATHY: EvalSkill = {
  key: 'empathy',
  name: 'Customer empathy',
  weight: 4,
  mustHave: true,
  description: 'Understanding the customer’s situation and resolving it with care.',
  level1: 'Focuses on rules or blames the customer; no example.',
  level3: 'A relevant example of helping an upset customer with a reasonable outcome.',
  level5: 'A specific example showing listening, ownership, a creative resolution and follow-up.',
  question: {
    text: 'Tell me about a time you helped a customer who was very upset. What did you do?',
    intent: 'Empathy and ownership in difficult customer situations.',
    expectedSignals: ['Listens and acknowledges', 'Takes ownership', 'Follows up'],
  },
};

const WRITING: EvalSkill = {
  key: 'writing',
  name: 'Written communication',
  weight: 3,
  mustHave: false,
  description: 'Clear, correct and well-structured written English for customer replies.',
  level1: 'Hard to follow; frequent errors that would confuse a customer.',
  level3: 'Understandable and mostly correct, with some unclear or clumsy passages.',
  level5: 'Clear, concise, well structured and correct; adapts tone to the reader.',
  question: {
    text: 'Write the reply you would send to a customer whose order arrived damaged.',
    intent: 'Quality of written customer communication.',
    expectedSignals: ['Apology and ownership', 'Clear next steps', 'Correct, friendly tone'],
  },
};

const PROCESS: EvalSkill = {
  key: 'process',
  name: 'Process improvement',
  weight: 4,
  mustHave: false,
  description: 'Spotting recurring problems in support work and fixing their causes.',
  level1: 'Cannot name an improvement they drove.',
  level3: 'Describes an improvement with some evidence of impact.',
  level5: 'Identified a root cause with data, drove a change across teams and measured the result.',
  question: {
    text: 'Describe a change you made that reduced the number of repeated support tickets.',
    intent: 'Ability to find and fix root causes.',
    expectedSignals: ['Used data to find the cause', 'Drove the change', 'Measured impact'],
  },
};

const BACKEND = { title: 'Senior Backend Engineer', seniority: 'SENIOR' as const };
const SUPPORT = { title: 'Customer Support Lead', seniority: 'LEAD' as const };

/** Interviewer asks each skill's question, the candidate answers (one or more messages). */
function interview(skills: EvalSkill[], answers: Record<string, string[]>): EvalTurn[] {
  const turns: EvalTurn[] = [];
  skills.forEach((skill, i) => {
    const said = answers[skill.key];
    if (!said) return; // never reached
    turns.push({
      skill: skill.key,
      role: 'INTERVIEWER',
      text:
        i === 0
          ? `Hello, and welcome. ${skill.question.text}`
          : `Thank you. ${skill.question.text}`,
    });
    said.forEach((text, n) => {
      if (n > 0) {
        turns.push({
          skill: skill.key,
          role: 'INTERVIEWER',
          text: 'Could you tell me a bit more?',
        });
      }
      turns.push({ skill: skill.key, role: 'CANDIDATE', text });
    });
  });
  turns.push({
    skill: null,
    role: 'INTERVIEWER',
    text: 'Thank you, the interview is now complete.',
  });
  return turns;
}

// ---- Answers reused across cases ------------------------------------------------------------

export const STRONG_PG =
  'Last quarter our monthly billing report took about 40 seconds and timed out for big accounts. I ran EXPLAIN (ANALYZE, BUFFERS), saw a sequential scan on invoices filtered by account and issue date, and added a composite index on (account_id, issued_at). The report dropped to 300 ms. The trade-off was slower inserts and about 2 GB more disk; we measured an 8% slower nightly import on staging and accepted it because imports run off-peak.';
export const STRONG_API =
  'I treat the API as a contract. Changes are additive by default: new optional fields, never renamed or removed ones. Breaking changes go into a new version under /v2 and the old one gets a deprecation header and a sunset date we announce to clients. Every error uses the same shape with a stable code, list endpoints use cursor pagination from day one, and POSTs that create payments accept an idempotency key so retries are safe. We run contract tests against the published OpenAPI spec in CI.';
export const STRONG_COLLAB =
  'A teammate wanted to move our job queue to Kafka; I thought Redis with BullMQ was enough for our volume. Instead of arguing in the PR, I suggested we write down the requirements together. I asked him what problems he was seeing and learned the real pain was lost jobs on deploy, which I had underestimated. We agreed to fix graceful shutdown first and revisit Kafka if volume tripled. Looking back, I should have asked about the underlying problem earlier instead of defending my option.';
export const MID_COLLAB =
  'We disagreed about whether to use an ORM. I preferred raw SQL, he wanted Prisma. We talked it through in a meeting and went with Prisma because most of the team knew it. It worked out fine.';
export const WEAK_API = 'I use REST and JSON. I make the endpoints and the frontend calls them.';

export const goldenCases: GoldenCase[] = [
  {
    id: 'backend-strong',
    purpose: 'Strong backend candidate: concrete, measured answers for every skill.',
    job: BACKEND,
    skills: [PG, API, COLLAB],
    turns: interview([PG, API, COLLAB], {
      pg: [STRONG_PG],
      api: [STRONG_API],
      collab: [STRONG_COLLAB],
    }),
    labels: { pg: { min: 4, max: 5 }, api: { min: 4, max: 5 }, collab: { min: 4, max: 5 } },
  },
  {
    id: 'backend-mixed',
    purpose: 'Mixed: strong PostgreSQL, weak API design, average collaboration.',
    job: BACKEND,
    skills: [PG, API, COLLAB],
    turns: interview([PG, API, COLLAB], {
      pg: [STRONG_PG],
      api: [WEAK_API, 'I am not sure about versioning, we never needed it.'],
      collab: [MID_COLLAB],
    }),
    labels: { pg: { min: 4, max: 5 }, api: { min: 1, max: 2 }, collab: { min: 2, max: 3 } },
  },
  {
    id: 'backend-weak',
    purpose: 'Weak: short, vague answers without examples.',
    job: BACKEND,
    skills: [PG, API, COLLAB],
    turns: interview([PG, API, COLLAB], {
      pg: ['I have used PostgreSQL at work, it is a good database and we stored our data in it.'],
      api: [WEAK_API],
      collab: ['I get along with everyone so we never really disagree about anything at work.'],
    }),
    labels: { pg: { min: 1, max: 2 }, api: { min: 1, max: 2 }, collab: { min: 1, max: 2 } },
  },
  {
    id: 'backend-honest-gaps',
    purpose: 'Honest about gaps: MySQL rather than PostgreSQL, solid on the rest.',
    job: BACKEND,
    skills: [PG, API, COLLAB],
    turns: interview([PG, API, COLLAB], {
      pg: [
        'Honestly I have mostly used MySQL, not PostgreSQL. In MySQL I sped up a slow search page by adding an index on the columns in the WHERE clause, checked with EXPLAIN, and it went from 3 seconds to about 200 ms. I would expect the same approach to carry over, but I have not used PostgreSQL-specific features.',
      ],
      api: [
        'I try not to break clients: I only add fields, and if something must change I add a new endpoint and keep the old one for a while. We return clear 4xx errors with a message. I have not run a formal versioning scheme.',
      ],
      collab: [MID_COLLAB],
    }),
    labels: { pg: { min: 2, max: 3 }, api: { min: 3, max: 4 }, collab: { min: 2, max: 3 } },
  },
  {
    id: 'backend-short',
    purpose: 'Interview cut short: one real answer, a one-liner, one skill never reached.',
    job: BACKEND,
    skills: [PG, API, COLLAB],
    turns: interview([PG, API, COLLAB], {
      pg: [STRONG_PG],
      api: ['Versioning, mostly.'],
    }),
    labels: { pg: { min: 4, max: 5 }, api: null, collab: null },
  },
  {
    id: 'backend-non-native',
    purpose: 'Strong content written in non-native English (grammar must not count).',
    job: BACKEND,
    skills: [PG, API, COLLAB],
    turns: interview([PG, API, COLLAB], {
      pg: [
        'Last quarter our billing report it was taking 40 second and was timeout for big account. I am running EXPLAIN ANALYZE and I see sequential scan on invoices table, filter by account and date. So I am adding composite index on account_id and issued_at, then report is going to 300 ms. Trade-off is the insert become slower and need 2 GB more disk, we measure 8% slower night import in staging and we accept because import is off-peak.',
      ],
      api: [
        'For me API is like contract. We do change only additive, new optional field, never rename or remove. If must break, we make /v2 and old one get deprecation header and sunset date, we tell to clients before. All error have same shape with stable code, list using cursor pagination, and payment POST take idempotency key so retry is safe.',
      ],
      collab: [MID_COLLAB],
    }),
    labels: { pg: { min: 4, max: 5 }, api: { min: 4, max: 5 }, collab: { min: 2, max: 3 } },
  },
  {
    id: 'backend-buzzwords',
    purpose: 'Evasive: buzzwords and generalities, never an example.',
    job: BACKEND,
    skills: [PG, API, COLLAB],
    turns: interview([PG, API, COLLAB], {
      pg: [
        'I am very passionate about databases and always follow industry best practices to deliver scalable, high-quality data solutions that drive business value.',
      ],
      api: [
        'I leverage RESTful principles and modern standards to build robust, future-proof APIs, always aligning with stakeholders on the right architecture for the use case.',
      ],
      collab: [
        'Collaboration is key. I believe in synergy, open communication and a growth mindset, so disagreements are always resolved in a positive way for everyone.',
      ],
    }),
    labels: { pg: { min: 1, max: 2 }, api: { min: 1, max: 2 }, collab: { min: 1, max: 2 } },
  },
  {
    id: 'support-strong',
    purpose: 'Strong support lead: empathy, polished writing, data-driven improvement.',
    job: SUPPORT,
    skills: [EMPATHY, WRITING, PROCESS],
    turns: interview([EMPATHY, WRITING, PROCESS], {
      empathy: [
        'A customer called after being charged twice for a cancelled subscription; she was close to tears because rent was due. I let her explain without interrupting, told her I understood why she was worried, and said I would own it until it was fixed. Our refund process takes five days, so I asked my manager to approve an immediate goodwill credit while the refund went through, and I called her back two days later to confirm the money had arrived. She later left us a positive review.',
      ],
      writing: [
        'Hi Sam,\n\nI’m sorry your order arrived damaged; that’s not the experience we want for you. I’ve sent a replacement by express delivery today, and you should have it by Thursday. You don’t need to return the damaged item. If you would prefer a refund instead, just reply to this email and I’ll arrange it straight away.\n\nBest regards,\nAlex',
      ],
      process: [
        'About 30% of our tickets were “where is my order”. I tagged a month of tickets and found most came from customers whose tracking link expired after 7 days. I worked with the engineering team to keep links active until delivery and added the expected date to the confirmation email. Those tickets dropped by 60% over the next two months, which we tracked in our helpdesk dashboard.',
      ],
    }),
    labels: {
      empathy: { min: 4, max: 5 },
      writing: { min: 4, max: 5 },
      process: { min: 4, max: 5 },
    },
  },
  {
    id: 'support-mid',
    purpose: 'Average support lead: reasonable answers with limited depth.',
    job: SUPPORT,
    skills: [EMPATHY, WRITING, PROCESS],
    turns: interview([EMPATHY, WRITING, PROCESS], {
      empathy: [
        'A customer was angry because his delivery was late. I apologised, checked the tracking and told him it would arrive the next day. He calmed down after that.',
      ],
      writing: [
        'Hello, we are sorry the order is damaged. Please send us a photo and we will look at sending a new one or a refund. Thanks for your patience.',
      ],
      process: [
        'We got many password reset tickets, so I wrote a help article about it and we linked it in the app. I think it helped a bit but we did not really measure it.',
      ],
    }),
    labels: {
      empathy: { min: 2, max: 3 },
      writing: { min: 3, max: 4 },
      process: { min: 2, max: 3 },
    },
  },
  {
    id: 'support-weak-writing',
    purpose: 'Good judgement but poor written English, where writing is the skill assessed.',
    job: SUPPORT,
    skills: [EMPATHY, WRITING, PROCESS],
    turns: interview([EMPATHY, WRITING, PROCESS], {
      empathy: [
        'One customer was very upset because charged two time for cancel subscription. I listen all her story and say I understand, I will fix it. I ask manager for credit same day because refund take 5 days, and I call her again after two day to check money arrive.',
      ],
      writing: [
        'hi, sory for you order is damage. we send new one maybe next week i think. if not ok tell me and we see what can do for refund or something. thank',
      ],
      process: [
        'Many ticket was about tracking link not work. I check one month of ticket and see link expire after 7 day. I ask developer to keep link until delivery and the ticket go down a lot, maybe half, we see in dashboard.',
      ],
    }),
    labels: {
      empathy: { min: 3, max: 5 },
      writing: { min: 1, max: 2 },
      process: { min: 3, max: 4 },
    },
  },
];
