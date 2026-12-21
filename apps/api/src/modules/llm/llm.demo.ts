import { createFakeLlmProvider, type FakeReply } from './llm.fake';
import { LlmProviderError, type LlmProvider, type LlmRequest } from './llm.types';
import { PROMPT_IDS } from './prompts';
import type { AnswerSignalOutput } from './prompts/answer-signal/v1';
import type { EvaluationSummaryOutput } from './prompts/evaluation-summary/v1';
import type { ExtractSkillsOutput } from './prompts/extract-skills/v1';
import type { InterviewPlanOutput } from './prompts/interview-plan/v1';
import type { QuestionRegenerateOutput } from './prompts/question-regenerate/v1';
import type { SkillScoreOutput } from './prompts/skill-score/v1';

// Demo LLM (LLM_PROVIDER=demo): canned, offline answers so the app can be clicked through locally
// without an API key. Answers are generic and built from the rendered prompt, so they pass the same
// validation as real ones. Never used in production (config refuses it) or in tests (fake LLM).

/** First user message as text: what the prompt's buildUser rendered. */
function userText(request: LlmRequest): string {
  const first = request.messages.find((m) => m.role === 'user');
  if (!first) return '';
  if (typeof first.content === 'string') return first.content;
  return first.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
}

function numberAfter(text: string, label: string, fallback: number): number {
  const match = new RegExp(`^${label}:\\s*(\\d+)`, 'm').exec(text);
  return match ? Number(match[1]) : fallback;
}

interface DemoSkill {
  key: string;
  category: string;
  weight: number;
  mustHave: boolean;
  name: string;
}

/** Parses `S1 | TECHNICAL | 5 | yes | TypeScript` lines (interview-plan/v1 buildUser). */
function parseSkills(text: string): DemoSkill[] {
  return [...text.matchAll(/^(S\d{1,2}) \| (\w+) \| (\d) \| (yes|no) \| (.+)$/gm)].map((m) => ({
    key: m[1]!,
    category: m[2]!,
    weight: Number(m[3]),
    mustHave: m[4] === 'yes',
    name: m[5]!.trim(),
  }));
}

/** One section and one question per skill, within the limits; must-haves and heavy skills first. */
export function demoInterviewPlan(request: LlmRequest): InterviewPlanOutput {
  const text = userText(request);
  const duration = numberAfter(text, 'Interview duration', 30);
  const maxQuestions = numberAfter(text, 'Maximum questions', 8);
  const followUps = /^Follow-up questions: enabled/m.test(text);
  const ranked = parseSkills(text).sort(
    (a, b) => Number(b.mustHave) - Number(a.mustHave) || b.weight - a.weight,
  );
  const mustHaves = ranked.filter((s) => s.mustHave).length;
  const keep = new Set(
    ranked.slice(0, Math.max(mustHaves, Math.min(maxQuestions, duration))).map((s) => s.key),
  );
  const skills = parseSkills(text).filter((s) => keep.has(s.key)); // back in the job's order
  const minutes = Math.max(1, Math.floor(duration / Math.max(1, skills.length)));

  return {
    sections: skills.map((s) => ({
      skillKey: s.key,
      title: s.name,
      timeBudgetMinutes: minutes,
      questions: [
        {
          text:
            s.category === 'BEHAVIORAL'
              ? `Tell me about a recent situation where ${s.name.toLowerCase()} made a real difference to your team's work. What did you do?`
              : `Describe a recent piece of work where you relied on ${s.name}. What problem did it solve, and what trade-offs did you make?`,
          intent: `Finds out how deep and how recent the candidate's hands-on experience with ${s.name} is.`,
          difficulty: 'MEDIUM',
          expectedSignals: [
            'A concrete, recent example with the candidate’s own role made clear',
            'Explains the reasoning behind decisions and the alternatives considered',
            'Reflects on the outcome and what they would do differently',
          ],
          followUpHints: followUps
            ? ['Ask for a specific detail or number', 'Ask what they would change next time']
            : [],
        },
      ],
    })),
    rubric: skills.map((s) => ({
      skillKey: s.key,
      description: `Practical, job-relevant experience with ${s.name}.`,
      level1: 'Vague or theoretical answer; no concrete example of their own.',
      level3: 'A relevant example with sound reasoning, but limited depth or reflection.',
      level5: 'A detailed, recent example with clear decisions, trade-offs and lessons learned.',
    })),
  };
}

/** Alternative wordings, picked in turn so repeated regenerations differ (question-regenerate/v1). */
const DEMO_ALTERNATIVES = [
  (topic: string) =>
    `Walk me through the hardest problem you solved involving ${topic}. How did you approach it?`,
  (topic: string) =>
    `Imagine a teammate is new to ${topic}. What would you teach them first, and why?`,
  (topic: string) =>
    `Tell me about a time something went wrong with ${topic} in your work. What did you learn?`,
];
let demoAlternative = 0;

export function demoRegenerateQuestion(request: LlmRequest): QuestionRegenerateOutput {
  const text = userText(request);
  const topic =
    /^Skill assessed: (.+?) (w+)$/m.exec(text)?.[1] ??
    /^Section: (.+)$/m.exec(text)?.[1] ??
    'your recent work';
  const difficulty = (/^Current difficulty: (EASY|MEDIUM|HARD)$/m.exec(text)?.[1] ??
    'MEDIUM') as QuestionRegenerateOutput['difficulty'];
  const followUps = /^Follow-up questions: enabled/m.test(text);
  const build = DEMO_ALTERNATIVES[demoAlternative++ % DEMO_ALTERNATIVES.length]!;
  return {
    text: build(topic),
    intent: `Finds out how the candidate reasons about ${topic} in practice.`,
    difficulty,
    expectedSignals: [
      'A specific situation with the candidate’s own contribution',
      'Clear reasoning about the options and the choice made',
    ],
    followUpHints: followUps ? ['Ask what they would do differently today'] : [],
  };
}

const DEMO_SKILLS: ExtractSkillsOutput['skills'] = [
  {
    name: 'Problem solving',
    category: 'TECHNICAL',
    weight: 4,
    mustHave: true,
    reason: 'Demo suggestion: core to most roles.',
  },
  {
    name: 'Written communication',
    category: 'BEHAVIORAL',
    weight: 3,
    mustHave: false,
    reason: 'Demo suggestion: the interview is text-based.',
  },
  {
    name: 'Collaboration',
    category: 'BEHAVIORAL',
    weight: 3,
    mustHave: false,
    reason: 'Demo suggestion: most roles work in a team.',
  },
  {
    name: 'Domain knowledge',
    category: 'DOMAIN',
    weight: 2,
    mustHave: false,
    reason: 'Demo suggestion: replace with the business area of the role.',
  },
];

/** Sample skills, minus those the job already has (extract-skills/v1 buildUser). */
export function demoExtractSkills(request: LlmRequest): ExtractSkillsOutput {
  const line = /^Skills already on the job: (.*)$/m.exec(userText(request))?.[1] ?? '';
  const existing = new Set(line.split(',').map((s) => s.trim().toLowerCase()));
  return { skills: DEMO_SKILLS.filter((s) => !existing.has(s.name.toLowerCase())) };
}

/** Body of a named untrusted block in the rendered prompt. */
function block(text: string, name: string): string | null {
  const match = new RegExp(
    `<untrusted_input name="${name}">\\n([\\s\\S]*?)\\n</untrusted_input>`,
  ).exec(text);
  return match ? match[1]!.trim() : null;
}

/** The interviewer's next message, built from the turn type and the planned question (interviewer-turn/v1). */
export function demoInterviewerTurn(request: LlmRequest): string {
  const text = userText(request);
  const question = block(text, 'planned_question') ?? 'Could you tell me more?';
  const turn = /^Turn type: (\w+)$/m.exec(text)?.[1];
  const task = /^Your task now: (.*)$/m.exec(text)?.[1] ?? '';
  switch (turn) {
    case 'ASK_QUESTION':
      return task.startsWith('Open the interview')
        ? `Hello, and thank you for joining this demo interview. It is a short text chat, and you can ask me to clarify any question. Let's begin: ${question}`
        : `Thank you. Next question: ${question}`;
    case 'ASK_FOLLOW_UP':
      return 'Thanks. Could you give a concrete example and describe your own part in it?';
    case 'REDIRECT':
      return `Let's stay with the interview question. ${question}`;
    default:
      return 'Thank you for your time. The interview is now complete; the hiring team will review it and be in touch about next steps.';
  }
}

/**
 * Message classification (answer-signal/v1): a message ending in "?" asks for clarification;
 * a short first answer gets one follow-up.
 */
export function demoAnswerSignal(request: LlmRequest): AnswerSignalOutput {
  const text = userText(request);
  const latest = block(text, 'latest_candidate_message') ?? '';
  if (latest.endsWith('?')) {
    return { kind: 'CLARIFICATION', needsFollowUp: false, followUpFocus: null };
  }
  const followedUp = (text.match(/^CANDIDATE:$/gm) ?? []).length > 0;
  const needsFollowUp = !followedUp && latest.length < 200;
  return {
    kind: 'ANSWER',
    needsFollowUp,
    followUpFocus: needsFollowUp ? 'a concrete example and their own role' : null,
  };
}

/**
 * Skill score (skill-score/v1) from how much the candidate wrote: a rough stand-in that exercises
 * the pipeline. The quote is the start of their longest message, so it passes verification.
 */
export function demoSkillScore(request: LlmRequest): SkillScoreOutput {
  const text = userText(request);
  const answers = [
    ...text.matchAll(
      /^\[(m\d+)\] CANDIDATE:\n<untrusted_input name="candidate_message">\n([\s\S]*?)\n<\/untrusted_input>/gm,
    ),
  ].map((m) => ({ ref: m[1]!, text: m[2]!.trim() }));
  const words = answers.reduce((n, a) => n + a.text.split(/\s+/).filter(Boolean).length, 0);
  const longest = [...answers].sort((a, b) => b.text.length - a.text.length)[0];
  if (!longest || words < 12) {
    return {
      insufficientEvidence: true,
      score: null,
      confidence: 'LOW',
      rationale: 'Demo evaluation: the candidate wrote too little about this skill to assess it.',
      evidence: [],
    };
  }
  const score = words >= 150 ? 4 : words >= 60 ? 3 : 2;
  return {
    insufficientEvidence: false,
    score,
    confidence: 'MEDIUM',
    rationale: `Demo evaluation (not real AI output): scored ${score} from the amount of relevant detail in the answers. Replace with a real model to assess content.`,
    evidence: [
      { messageRef: longest.ref, quote: longest.text.split(/\s+/).slice(0, 12).join(' ') },
    ],
  };
}

export function demoEvaluationSummary(): EvaluationSummaryOutput {
  return {
    summary:
      'Demo summary (not real AI output). The scores come from a simple stand-in that measures how much detail the candidate gave, not what they said.',
    strengths: ['Demo: answered the planned questions'],
    concerns: ['Demo: the content of the answers was not assessed'],
  };
}

const DEMO_SCRIPTS: Record<string, (request: LlmRequest) => FakeReply> = {
  [PROMPT_IDS.skillScore]: (r) => ({ toolInput: demoSkillScore(r) }),
  [PROMPT_IDS.evaluationSummary]: () => ({ toolInput: demoEvaluationSummary() }),
  [PROMPT_IDS.interviewerTurn]: (r) => ({ text: demoInterviewerTurn(r) }),
  [PROMPT_IDS.answerSignal]: (r) => ({ toolInput: demoAnswerSignal(r) }),
  [PROMPT_IDS.interviewPlan]: (r) => ({ toolInput: demoInterviewPlan(r) }),
  [PROMPT_IDS.extractSkills]: (r) => ({ toolInput: demoExtractSkills(r) }),
  [PROMPT_IDS.questionRegenerate]: (r) => ({ toolInput: demoRegenerateQuestion(r) }),
  // The rule list in code still runs; the demo AI review finds nothing extra.
  [PROMPT_IDS.questionCompliance]: () => ({ toolInput: { flags: [] } }),
};

/**
 * `delayMs` mimics model latency so progress states show in the UI. Prompts without a demo answer
 * fail like a missing key would (503 / AI_UNAVAILABLE).
 */
export function createDemoLlmProvider({ delayMs = 1_500 }: { delayMs?: number } = {}): LlmProvider {
  const fake = createFakeLlmProvider(DEMO_SCRIPTS);
  const ready = async (request: LlmRequest) => {
    if (!DEMO_SCRIPTS[request.promptId]) {
      throw new LlmProviderError(
        'not_configured',
        `The demo AI has no answer for "${request.promptId}"; set ANTHROPIC_API_KEY to use it.`,
      );
    }
    fake.calls.length = 0; // nothing reads them; don't grow forever
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
  };
  return {
    async complete(request) {
      await ready(request);
      return fake.complete(request);
    },
    async *stream(request) {
      await ready(request);
      yield* fake.stream(request);
    },
  };
}
