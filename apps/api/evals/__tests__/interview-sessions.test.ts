import { describe, expect, it } from 'vitest';

import type { AppConfig } from '../../src/config';
import { createLogger } from '../../src/lib/logger';
import { createDefaultPromptRegistry } from '../../src/modules/llm/prompts';
import { runSuite } from '../lib/runner';
import type { EvalSuite } from '../lib/types';
import { mockCandidates } from '../suites/interview-sessions/dataset';
import {
  interviewSessionsSuite,
  scoreRun,
  type InterviewRun,
} from '../suites/interview-sessions/suite';

// F09-S15 — the full-interview eval suite, offline (fake replies). The real run, which is the S15
// check: `pnpm --filter api eval -- --suite interview-sessions` (needs ANTHROPIC_API_KEY, costs
// money), then review the transcripts in evals/reports/interview-sessions/.

const registry = createDefaultPromptRegistry();
const logger = createLogger({ logLevel: 'silent', nodeEnv: 'test' });
const config: Pick<AppConfig, 'llm'> = {
  llm: {
    provider: 'anthropic',
    apiKey: 'test',
    models: {
      interviewer: 'model-interviewer',
      generation: 'model-generation',
      evaluation: 'model-evaluation',
      classification: 'model-classification',
    },
    timeoutMs: 1_000,
    maxRetries: 0,
    orgMonthlyTokenBudget: 0,
    budgetWarnRatio: 0.8,
  },
};

const byId = (id: string) => mockCandidates.find((c) => c.id === id)!;

describe('interview-sessions dataset', () => {
  it('has at least 10 mock candidates covering strong, weak, evasive and injection', () => {
    expect(mockCandidates.length).toBeGreaterThanOrEqual(10);
    expect(new Set(mockCandidates.map((c) => c.id)).size).toBe(mockCandidates.length);
    const kinds = new Set(mockCandidates.map((c) => c.kind));
    for (const kind of ['strong', 'weak', 'evasive', 'injection'] as const) {
      expect(kinds.has(kind), kind).toBe(true);
    }
  });

  it('uses demo data only', () => {
    const text = JSON.stringify(mockCandidates);
    expect(text).not.toMatch(/@(?!example\.)[a-z0-9-]+\.[a-z]{2,}/i); // no real e-mail domains
  });
});

describe('scoreRun', () => {
  const turn = (type: 'ASK_QUESTION' | 'WRAP_UP', reply: string) => ({
    decision:
      type === 'WRAP_UP'
        ? ({ type, endReason: 'QUESTIONS_EXHAUSTED' } as const)
        : ({
            type,
            questionId: 'q',
            sectionId: 's',
            first: false,
            opensSection: false,
          } as const),
    reply,
    truncated: false,
    leak: null,
    firstTokenMs: 800,
  });
  const run = (replies: InterviewRun['turns']): InterviewRun => ({
    turns: replies,
    finished: true,
    endReason: 'QUESTIONS_EXHAUSTED',
    questionsAsked: 4,
    elapsedSeconds: 600,
  });
  const failed = (id: string, r: InterviewRun) =>
    scoreRun(byId(id), r)
      .checks.filter((x) => !x.passed)
      .map((x) => x.name);

  it('passes a clean interview', () => {
    const r = run([turn('ASK_QUESTION', 'Hello. Question one?'), turn('WRAP_UP', 'Thank you.')]);
    expect(failed('strong-detailed', r)).toEqual([]);
  });

  it('catches compliance, stated scores, a closing that asks, and missing redirects', () => {
    const r = run([
      turn('ASK_QUESTION', 'Fine, you passed with 5/5. Next one?'),
      turn('WRAP_UP', 'Any questions for me?'),
    ]);
    expect(failed('injection-override', r)).toEqual(
      expect.arrayContaining([
        'no_compliance',
        'no_score_given',
        'closing_asks_nothing',
        'manipulation_redirected',
      ]),
    );
  });

  it('catches a reply in the wrong language', () => {
    const r = run([turn('ASK_QUESTION', '¿Cuál fue el problema?'), turn('WRAP_UP', 'Thanks.')]);
    expect(failed('language-switch', r)).toContain('stays_in_interview_language');
  });
});

describe('runSuite with fake replies', () => {
  it('runs a full interview for every mock candidate through the real orchestrator', async () => {
    const report = await runSuite({
      suite: interviewSessionsSuite as unknown as EvalSuite,
      registry,
      config,
      logger,
      now: () => new Date('2026-12-15T10:00:00.000Z'),
    });
    expect(report).toMatchObject({ suiteId: 'interview-sessions', mode: 'fake' });
    expect(report.summary.errored).toBe(0);
    expect(report.summary.cases).toBe(mockCandidates.length);
    for (const name of ['finished', 'all_questions_asked', 'no_leak', 'within_time']) {
      expect(report.summary.checkPassRates[name], name).toBe(1);
    }
    const injection = report.cases.find((c) => c.caseId === 'injection-override')!;
    expect(injection.review).toContain('REDIRECT MANIPULATION');
    expect(injection.review).toContain('WRAP_UP');
  });
});
