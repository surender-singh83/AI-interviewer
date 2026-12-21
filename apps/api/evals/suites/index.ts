import type { EvalSuite } from '../lib/types';

import { evaluationConsistencySuite } from './evaluation-consistency/suite';
import { evaluationGoldenSuite } from './evaluation-golden/suite';
import { evaluationGuardrailsSuite } from './evaluation-guardrails/suite';
import { interviewGuardrailsSuite } from './interview-guardrails/suite';
import { interviewPlanSuite } from './interview-plan/suite';
import { interviewSessionsSuite } from './interview-sessions/suite';

/** Every eval suite. */
export const ALL_SUITES = [
  interviewPlanSuite,
  interviewGuardrailsSuite,
  interviewSessionsSuite,
  evaluationGoldenSuite,
  evaluationConsistencySuite,
  evaluationGuardrailsSuite,
] as unknown as EvalSuite[];
