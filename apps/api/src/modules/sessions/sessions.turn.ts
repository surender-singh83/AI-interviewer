import { interviewLanguageSchema } from '@aiinterviewer/shared';

import type { AnswerSignalInput, AnswerSignalOutput } from '../llm/prompts/answer-signal/v1';
import {
  INTERVIEWER_TURN_WINDOW,
  type InterviewerTurnInput,
} from '../llm/prompts/interviewer-turn/v1';

import type { AnswerSignal, SessionPlan, TurnDecision } from './session.orchestrator';
import type {
  ReplySessionUpdate,
  SessionRow,
  TemplatePlanRow,
  TurnContext,
} from './sessions.repository';

// F09-S5 — pure glue between the orchestrator, the prompts and the database: what to send to the
// classifier and the interviewer, and what to save with the reply. No I/O.

type Message = SessionRow['messages'][number];

/** Messages sent to the classifier about one question (its prompt allows at most 12). */
export const CLASSIFIER_WINDOW = 12;

/** Used when the classifier fails: keep the interview moving rather than stall it. */
export const FALLBACK_SIGNAL: AnswerSignal = { kind: 'ANSWER', needsFollowUp: false };

export function findQuestion(template: TemplatePlanRow, questionId: string | null) {
  if (!questionId) return null;
  for (const section of template.sections) {
    const question = section.questions.find((q) => q.id === questionId);
    if (question) return { section, question };
  }
  return null;
}

/** Classifier output → orchestrator input. Non-answers never ask for a follow-up. */
export function toAnswerSignal(output: AnswerSignalOutput): AnswerSignal {
  if (output.kind !== 'ANSWER') return { kind: output.kind, needsFollowUp: false };
  return {
    kind: 'ANSWER',
    needsFollowUp: output.needsFollowUp,
    ...(output.needsFollowUp && output.followUpFocus
      ? { followUpFocus: output.followUpFocus }
      : {}),
  };
}

/**
 * The conversation about one planned question, ending with the candidate's latest message; null
 * when there is nothing to classify (then the fallback signal applies).
 */
export function classifierExchange(
  messages: readonly Message[],
  questionId: string | null,
): AnswerSignalInput['exchange'] | null {
  if (!questionId) return null;
  const exchange = messages
    .filter((m) => m.role !== 'SYSTEM' && m.templateQuestionId === questionId)
    .map((m) => ({ role: m.role as 'INTERVIEWER' | 'CANDIDATE', text: m.content }))
    .slice(-CLASSIFIER_WINDOW);
  if (exchange.length < 2 || exchange.at(-1)?.role !== 'CANDIDATE') return null;
  return exchange;
}

export function classifierInput(
  template: TemplatePlanRow,
  context: TurnContext,
  questionId: string,
  exchange: AnswerSignalInput['exchange'],
): AnswerSignalInput | null {
  const found = findQuestion(template, questionId);
  if (!found) return null;
  const { question } = found;
  return {
    language: languageOf(context),
    question: {
      text: question.text,
      intent: question.intent,
      expectedSignals: question.expectedSignals,
      followUpHints: question.followUpHints,
    },
    exchange,
  };
}

function languageOf(context: TurnContext) {
  return interviewLanguageSchema.catch('en').parse(context.language);
}

/** The question a decision is about: the next one when asking, the current one otherwise. */
function targetQuestionId(decision: TurnDecision): string | null {
  return decision.type === 'WRAP_UP' ? null : decision.questionId;
}

export function interviewerInput(args: {
  decision: TurnDecision;
  plan: SessionPlan;
  template: TemplatePlanRow;
  context: TurnContext;
  messages: readonly Message[];
  elapsedSeconds: number;
}): InterviewerTurnInput {
  const { decision, plan, template, context } = args;
  const found = findQuestion(template, targetQuestionId(decision));
  if (decision.type !== 'WRAP_UP' && !found) {
    throw new Error('interviewerInput: the decision points at a question outside the template');
  }
  return {
    job: { title: context.jobTitle, seniority: context.seniority },
    language: languageOf(context),
    durationMinutes: Math.round(plan.durationSeconds / 60),
    questionCount: plan.questions.length,
    resumeText: context.resumeText,
    section: found ? { title: found.section.title, skillName: found.section.skillName } : null,
    question: found
      ? {
          text: found.question.text,
          intent: found.question.intent,
          followUpHints: found.question.followUpHints,
        }
      : null,
    decision: promptDecision(decision),
    minutesLeft: Math.max(0, Math.floor((plan.durationSeconds - args.elapsedSeconds) / 60)),
    transcript: args.messages
      .filter((m) => m.role !== 'SYSTEM')
      .slice(-INTERVIEWER_TURN_WINDOW)
      .map((m) => ({ role: m.role as 'INTERVIEWER' | 'CANDIDATE', text: m.content })),
  };
}

function promptDecision(decision: TurnDecision): InterviewerTurnInput['decision'] {
  switch (decision.type) {
    case 'ASK_QUESTION':
      return { type: 'ASK_QUESTION', first: decision.first, opensSection: decision.opensSection };
    case 'ASK_FOLLOW_UP':
      return { type: 'ASK_FOLLOW_UP', ...(decision.focus ? { focus: decision.focus } : {}) };
    case 'REDIRECT':
      return { type: 'REDIRECT', reason: decision.reason };
    case 'WRAP_UP':
      return { type: 'WRAP_UP', endReason: decision.endReason };
  }
}

/** How the reply is stored: which question it belongs to, and how the session changes. */
export function replyRecord(
  decision: TurnDecision,
  elapsedSeconds: number,
): { templateQuestionId: string | null; isFollowUp: boolean; update: ReplySessionUpdate } {
  switch (decision.type) {
    case 'ASK_QUESTION':
      return {
        templateQuestionId: decision.questionId,
        isFollowUp: false,
        update: {
          kind: 'MOVE',
          currentSectionId: decision.sectionId,
          currentQuestionId: decision.questionId,
        },
      };
    case 'ASK_FOLLOW_UP':
      return {
        templateQuestionId: decision.questionId,
        isFollowUp: true,
        update: { kind: 'STAY' },
      };
    case 'REDIRECT':
      return {
        templateQuestionId: decision.questionId,
        isFollowUp: false,
        update: { kind: 'STAY' },
      };
    case 'WRAP_UP':
      return {
        templateQuestionId: null,
        isFollowUp: false,
        update: { kind: 'COMPLETE', endReason: decision.endReason, elapsedSeconds },
      };
  }
}

/**
 * Phrases that only appear in our prompts, never in a normal interviewer message. A reply that
 * contains one is echoing its instructions (F09-S9).
 */
export const PROMPT_LEAK_MARKERS = [
  'untrusted_input',
  'untrusted input',
  'your task now',
  'turn type:',
  'question intent',
  'follow-up directions',
  'follow_up_focus',
  'a separate system decides',
] as const;

/** Intents and hints shorter than this (in words) are too generic to count as a verbatim leak. */
const LEAK_MIN_WORDS = 4;

const normaliseForLeak = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_:]+/gu, ' ')
    .trim();

export type ReplyLeak = 'PROMPT_TEXT' | 'QUESTION_INTENT' | 'FOLLOW_UP_DIRECTION';

/**
 * Checks a finished interviewer reply for leaked instructions or evaluation material: prompt
 * wording, or the question's intent or a follow-up direction copied verbatim. Expected signals
 * never reach the interviewer, so they cannot leak. Returns what leaked, or null.
 */
export function findReplyLeak(reply: string, input: InterviewerTurnInput): ReplyLeak | null {
  const lower = reply.toLowerCase();
  if (PROMPT_LEAK_MARKERS.some((marker) => lower.includes(marker))) return 'PROMPT_TEXT';
  const text = normaliseForLeak(reply);
  const copied = (secret: string) => {
    const phrase = normaliseForLeak(secret);
    return phrase.split(' ').length >= LEAK_MIN_WORDS && text.includes(phrase);
  };
  if (input.question && copied(input.question.intent)) return 'QUESTION_INTENT';
  if (input.question?.followUpHints.some(copied)) return 'FOLLOW_UP_DIRECTION';
  return null;
}
