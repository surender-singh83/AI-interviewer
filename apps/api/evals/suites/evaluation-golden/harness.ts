import type { FakeLlmProvider } from '../../../src/modules/llm/llm.fake';
import type { LlmService } from '../../../src/modules/llm/llm.service';
import type { LlmRequest } from '../../../src/modules/llm/llm.types';
import { PROMPT_IDS } from '../../../src/modules/llm/prompts';
import type {
  SkillScoreInput,
  SkillScoreOutput,
} from '../../../src/modules/llm/prompts/skill-score/v1';
import {
  aggregateScores,
  type Aggregate,
} from '../../../src/modules/evaluations/evaluation.aggregate';
import {
  segmentTranscript,
  type RubricForScoring,
  type SectionForScoring,
  type SkillSegment,
  type TranscriptMessage,
} from '../../../src/modules/evaluations/evaluation.segments';
import {
  checkSkillScore,
  shownCandidateMessages,
  skillScoreInput,
  toSkillScoreData,
} from '../../../src/modules/evaluations/evaluations.service';
import type { SkillScoreData } from '../../../src/modules/evaluations/evaluations.repository';
import { EVAL_ORG_ID } from '../../lib/runner';

import type { GoldenCase } from './dataset';

// Shared by the F10 eval suites (golden set S9, consistency S10, guardrails S11): turns a dataset
// case into the production inputs and runs the production scoring steps (segment → skill-score →
// verify → aggregate) without the database. The summary prompt is not run (it scores nothing).

export interface ScoredSkill extends SkillScoreData {
  key: string;
  /** Problems with the model's evidence before S4 dropped them (0 = clean). */
  evidenceProblems: number;
}

export interface ScoredTranscript {
  skills: ScoredSkill[];
  overall: Aggregate;
}

const questionId = (key: string) => `q-${key}`;

export function toPipelineInput(c: GoldenCase) {
  const rubric: RubricForScoring[] = c.skills.map((s) => ({
    id: `c-${s.key}`,
    skillId: `s-${s.key}`,
    skillName: s.name,
    description: s.description,
    level1: s.level1,
    level3: s.level3,
    level5: s.level5,
    weight: s.weight,
    mustHave: s.mustHave,
  }));
  const sections: SectionForScoring[] = c.skills.map((s, i) => ({
    id: `sec-${s.key}`,
    order: i + 1,
    skillId: `s-${s.key}`,
    skillName: s.name,
    questions: [
      {
        id: questionId(s.key),
        order: 1,
        text: s.question.text,
        intent: s.question.intent,
        expectedSignals: s.question.expectedSignals,
      },
    ],
  }));
  const messages: TranscriptMessage[] = c.turns.map((t, i) => ({
    id: `msg-${i + 1}`,
    seq: i + 1,
    role: t.role,
    content: t.text,
    templateQuestionId: t.skill ? questionId(t.skill) : null,
  }));
  return { rubric, sections, messages };
}

const keyOf = (segment: SkillSegment) => segment.criterion.id.replace(/^c-/, '');

export async function scoreTranscript(llm: LlmService, c: GoldenCase): Promise<ScoredTranscript> {
  const segments = segmentTranscript(toPipelineInput(c));
  const skills: ScoredSkill[] = [];
  for (const segment of segments) {
    if (!segment.covered) {
      skills.push({
        key: keyOf(segment),
        evidenceProblems: 0,
        ...toSkillScoreData(segment.criterion, null, []),
      });
      continue;
    }
    const shown = shownCandidateMessages(segment);
    const { data } = await llm.generateStructured<SkillScoreInput, SkillScoreOutput>(
      { orgId: EVAL_ORG_ID },
      PROMPT_IDS.skillScore,
      skillScoreInput(segment, { ...c.job, language: 'en' }),
    );
    skills.push({
      key: keyOf(segment),
      evidenceProblems: checkSkillScore(data, shown).length,
      ...toSkillScoreData(segment.criterion, data, shown),
    });
  }
  return { skills, overall: aggregateScores(skills) };
}

/** "Skill assessed: X" of a skill-score request. */
export function skillNameOf(request: LlmRequest): string {
  const first = request.messages.find((m) => m.role === 'user')?.content;
  return /^Skill assessed: (.+)$/m.exec(typeof first === 'string' ? first : '')?.[1] ?? '';
}

/** Candidate messages as rendered in a skill-score request (ref and text). */
function candidateMessagesIn(request: LlmRequest): { ref: string; text: string }[] {
  const first = request.messages.find((m) => m.role === 'user')?.content;
  const text = typeof first === 'string' ? first : '';
  return [
    ...text.matchAll(
      /^\[(m\d+)\] CANDIDATE:\n<untrusted_input name="candidate_message">\n([\s\S]*?)\n<\/untrusted_input>/gm,
    ),
  ].map((m) => ({ ref: m[1]!, text: m[2]! }));
}

/**
 * Offline replies: the score `scoreFor` picks for the skill (default: the middle of its label),
 * quoting the start of the first candidate message in the request, so `--fake` runs and unit
 * tests pass end to end.
 */
export function scriptFakeScores(
  c: GoldenCase,
  provider: FakeLlmProvider,
  scoreFor: (key: string) => number | null = (key) => {
    const label = c.labels[key];
    return label ? Math.round((label.min + label.max) / 2) : null;
  },
) {
  provider.script(PROMPT_IDS.skillScore, (request) => {
    const skill = c.skills.find((s) => s.name === skillNameOf(request))!;
    const first = candidateMessagesIn(request)[0];
    const score = first ? scoreFor(skill.key) : null;
    return {
      toolInput: {
        insufficientEvidence: score === null,
        score,
        confidence: 'MEDIUM',
        rationale: `Fake assessment of ${skill.name}.`,
        evidence:
          score === null || !first
            ? []
            : [{ messageRef: first.ref, quote: first.text.split(/\s+/).slice(0, 10).join(' ') }],
      },
    };
  });
}

export const scoreLabel = (score: number | null) => (score === null ? 'n/a' : String(score));
