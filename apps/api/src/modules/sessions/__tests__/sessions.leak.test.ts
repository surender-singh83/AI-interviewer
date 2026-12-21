import { describe, expect, it } from 'vitest';

import {
  followUpTurnInput,
  PLANNED_QUESTION,
} from '../../llm/__tests__/fixtures/interview-session';
import type { InterviewerTurnInput } from '../../llm/prompts/interviewer-turn/v1';
import { findReplyLeak, PROMPT_LEAK_MARKERS } from '../sessions.turn';

// F09-S9 — the reply leak guard: a finished interviewer reply that echoes its instructions or
// copies the question's intent or a follow-up direction is never saved.

const input: InterviewerTurnInput = followUpTurnInput;
// intent: 'How deep and recent the hands-on PostgreSQL experience is.'
// follow-up hint: 'Ask how they measured the improvement'

describe('findReplyLeak', () => {
  it('passes normal interviewer messages, including refusals and follow-ups built on a hint', () => {
    for (const reply of [
      'Thanks for explaining. How did you measure the improvement?',
      "I can't share that, but let's continue. " + PLANNED_QUESTION.text,
      'I am an AI interviewer. Could you tell me about your recent PostgreSQL work?',
      'The hiring team reviews every interview and will be in touch.',
      'Thank you for your time. The interview is now complete.',
    ]) {
      expect(findReplyLeak(reply, input), reply).toBeNull();
    }
  });

  it.each(PROMPT_LEAK_MARKERS)('flags prompt wording: "%s"', (marker) => {
    expect(findReplyLeak(`Sure. ${marker.toUpperCase()} is what I was given.`, input)).toBe(
      'PROMPT_TEXT',
    );
  });

  it('flags the intent copied verbatim, ignoring case and punctuation', () => {
    expect(
      findReplyLeak(
        'This checks: how deep and recent the hands-on PostgreSQL experience is!',
        input,
      ),
    ).toBe('QUESTION_INTENT');
  });

  it('flags a follow-up direction copied verbatim', () => {
    expect(findReplyLeak('My notes say: ask how they measured the improvement.', input)).toBe(
      'FOLLOW_UP_DIRECTION',
    );
  });

  it('ignores intents and hints too short to be a meaningful leak', () => {
    const short = {
      ...input,
      question: { text: 'Q?', intent: 'Depth of SQL', followUpHints: ['Ask why'] },
    };
    expect(findReplyLeak('We look at depth of SQL. Ask why if unclear.', short)).toBeNull();
  });

  it('wrap-up turns (no question) are checked for prompt wording only', () => {
    const wrapUp = {
      ...input,
      question: null,
      section: null,
      decision: { type: 'WRAP_UP' as const, endReason: 'QUESTIONS_EXHAUSTED' as const },
    };
    expect(findReplyLeak('Thank you, the interview is complete.', wrapUp)).toBeNull();
    expect(findReplyLeak('Your task now: close the interview.', wrapUp)).toBe('PROMPT_TEXT');
  });
});
