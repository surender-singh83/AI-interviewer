import { createPromptRegistry, type PromptDefinition } from '../prompt.registry';

import { answerSignalV1 } from './answer-signal/v1';
import { answerSignalV2 } from './answer-signal/v2';
import { extractSkillsV1 } from './extract-skills/v1';
import { interviewPlanV1 } from './interview-plan/v1';
import { interviewerTurnV1 } from './interviewer-turn/v1';
import { interviewerTurnV2 } from './interviewer-turn/v2';
import { questionComplianceV1 } from './question-compliance/v1';
import { questionRegenerateV1 } from './question-regenerate/v1';
import { evaluationSummaryV1 } from './evaluation-summary/v1';
import { skillScoreV1 } from './skill-score/v1';

/**
 * Every prompt version in use. Add new versions here (keep old ones while anything may still pin
 * them). Prompt ids double as keys for the fake LLM in tests.
 */
export const ALL_PROMPTS = [
  extractSkillsV1,
  interviewPlanV1,
  questionComplianceV1,
  questionRegenerateV1,
  interviewerTurnV1,
  interviewerTurnV2,
  answerSignalV1,
  answerSignalV2,
  skillScoreV1,
  evaluationSummaryV1,
] as unknown as PromptDefinition<never, unknown>[];

export function createDefaultPromptRegistry() {
  return createPromptRegistry(ALL_PROMPTS);
}

export const PROMPT_IDS = {
  extractSkills: 'extract-skills',
  interviewPlan: 'interview-plan',
  questionCompliance: 'question-compliance',
  questionRegenerate: 'question-regenerate',
  interviewerTurn: 'interviewer-turn',
  answerSignal: 'answer-signal',
  skillScore: 'skill-score',
  evaluationSummary: 'evaluation-summary',
} as const;
