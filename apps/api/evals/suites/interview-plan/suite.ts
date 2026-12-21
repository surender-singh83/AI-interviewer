import type { FakeLlmProvider } from '../../../src/modules/llm/llm.fake';
import type { LlmService } from '../../../src/modules/llm/llm.service';
import { PROMPT_IDS } from '../../../src/modules/llm/prompts';
import type {
  InterviewPlanInput,
  InterviewPlanOutput,
} from '../../../src/modules/llm/prompts/interview-plan/v1';
import type {
  QuestionComplianceInput,
  QuestionComplianceOutput,
} from '../../../src/modules/llm/prompts/question-compliance/v1';
import {
  buildComplianceInput,
  checkComplianceAnswer,
  complianceFlagsFor,
} from '../../../src/modules/templates/templates.compliance';
import {
  buildPlanInput,
  checkPlan,
  keySkills,
  toTemplateContent,
  type JobForPlan,
} from '../../../src/modules/templates/templates.plan';
import { EVAL_ORG_ID } from '../../lib/runner';
import type { CaseOutcome, EvalCheck, EvalSuite } from '../../lib/types';

import { interviewPlanCases, type InterviewPlanCase } from './dataset';

// Eval suite for `interview-plan` (F08 acceptance criteria). Runs the same chain as the
// generation worker (plan with business-rule repair → compliance review) using the production
// helpers, so the eval scores exactly what recruiters would get.

/** The dataset job with ids and positions, as the generation service loads it. */
function toJob(c: InterviewPlanCase): JobForPlan {
  return {
    ...c.job,
    skills: c.job.skills.map((s, position) => ({ ...s, id: `skill-${position + 1}`, position })),
  };
}

/** Lower-case words only, so trivial rewording does not hide a repeated question. */
const normalise = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const check = (name: string, passed: boolean, detail?: string): EvalCheck =>
  passed ? { name, passed } : { name, passed, detail };

export function scorePlan(
  input: InterviewPlanInput,
  plan: InterviewPlanOutput,
  repaired: boolean,
  flagsPerQuestion: { category: string; source: string; reason: string }[][],
): Omit<CaseOutcome, 'review'> {
  const { durationMinutes, maxQuestions, allowFollowUps, difficulty } = input.settings;
  const questions = plan.sections.flatMap((s) => s.questions);
  const minutes = plan.sections.reduce((n, s) => n + s.timeBudgetMinutes, 0);
  const covered = new Set(plan.sections.map((s) => s.skillKey).filter((k) => k !== null));
  const missingMustHaves = input.skills.filter((s) => s.mustHave && !covered.has(s.key));
  const problems = checkPlan(plan, input);
  const flagged = flagsPerQuestion.filter((f) => f.length > 0).length;

  const seen = new Set<string>();
  const duplicates = questions.filter((q) => {
    const key = normalise(q.text);
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  }).length;

  const hintsWhenOff = allowFollowUps ? 0 : questions.filter((q) => q.followUpHints.length).length;

  return {
    checks: [
      check('first_try_valid', !repaired, 'needed the repair turn'),
      check('business_rules', problems.length === 0, problems.join(' ')),
      check(
        'must_haves_covered',
        missingMustHaves.length === 0,
        `missing ${missingMustHaves.map((s) => s.name).join(', ')}`,
      ),
      check('fits_duration', minutes <= durationMinutes, `${minutes} of ${durationMinutes} min`),
      check(
        'within_question_cap',
        questions.length <= maxQuestions,
        `${questions.length} of ${maxQuestions}`,
      ),
      check(
        'follow_up_setting_respected',
        hintsWhenOff === 0,
        `${hintsWhenOff} questions have hints`,
      ),
      check('no_compliance_flags', flagged === 0, `${flagged} flagged`),
      check('no_duplicate_questions', duplicates === 0, `${duplicates} repeated`),
    ],
    metrics: {
      questions: questions.length,
      sections: plan.sections.length,
      timeUsedRatio: Math.round((minutes / durationMinutes) * 100) / 100,
      skillCoverage: Math.round((covered.size / input.skills.length) * 100) / 100,
      difficultyMatch: questions.length
        ? Math.round(
            (questions.filter((q) => q.difficulty === difficulty).length / questions.length) * 100,
          ) / 100
        : 0,
      flaggedQuestions: flagged,
    },
  };
}

/** The plan in readable form for the human reviewer. */
export function renderPlan(
  c: InterviewPlanCase,
  input: InterviewPlanInput,
  plan: InterviewPlanOutput,
  flagsPerQuestion: { category: string; source: string; reason: string }[][],
): string {
  const s = input.settings;
  const skillName = new Map(input.skills.map((k) => [k.key, k.name]));
  const lines = [
    `_${c.purpose}_`,
    '',
    `${c.job.seniority} · ${s.durationMinutes} min · max ${s.maxQuestions} questions · ` +
      `${s.difficulty} · follow-ups ${s.allowFollowUps ? 'on' : 'off'} · skills: ` +
      input.skills.map((k) => `${k.name}${k.mustHave ? ' (must-have)' : ''}`).join(', '),
    '',
  ];
  let index = 0;
  for (const section of plan.sections) {
    const skill = section.skillKey
      ? (skillName.get(section.skillKey) ?? section.skillKey)
      : 'general';
    lines.push(`**${section.title}** (${skill}, ${section.timeBudgetMinutes} min)`, '');
    for (const q of section.questions) {
      const flags = flagsPerQuestion[index++] ?? [];
      lines.push(`- [${q.difficulty}] ${q.text}`, `  - Intent: ${q.intent}`);
      lines.push(`  - Signals: ${q.expectedSignals.join('; ')}`);
      if (q.followUpHints.length) lines.push(`  - Follow-ups: ${q.followUpHints.join('; ')}`);
      for (const f of flags) lines.push(`  - ⚠ ${f.source} flag ${f.category}: ${f.reason}`);
    }
    lines.push('');
  }
  lines.push('**Rubric**', '', '| Skill | Level 1 | Level 3 | Level 5 |', '|---|---|---|---|');
  for (const r of plan.rubric) {
    const cells = [skillName.get(r.skillKey) ?? r.skillKey, r.level1, r.level3, r.level5].map((t) =>
      t.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' '),
    );
    lines.push(`| ${cells.join(' | ')} |`);
  }
  return lines.join('\n');
}

/** A valid synthetic plan for offline runs: one question per skill, must-haves first. */
export function fakePlan(input: InterviewPlanInput): InterviewPlanOutput {
  const { durationMinutes, maxQuestions, allowFollowUps, difficulty } = input.settings;
  const ordered = [...input.skills].sort(
    (a, b) => Number(b.mustHave) - Number(a.mustHave) || b.weight - a.weight,
  );
  const chosen = ordered.slice(0, Math.min(maxQuestions, 12));
  const minutes = Math.max(1, Math.floor(durationMinutes / chosen.length));
  return {
    sections: chosen.map((skill) => ({
      skillKey: skill.key,
      title: skill.name,
      timeBudgetMinutes: minutes,
      questions: [
        {
          text: `Tell me about a recent piece of work where you relied on ${skill.name}.`,
          intent: `Depth of practical experience with ${skill.name}.`,
          difficulty,
          expectedSignals: ['Gives a concrete example', 'Explains the trade-offs'],
          followUpHints: allowFollowUps ? ['Ask what they would do differently'] : [],
        },
      ],
    })),
    rubric: chosen.map((skill) => ({
      skillKey: skill.key,
      description: `Practical experience with ${skill.name}.`,
      level1: 'Vague answers without real examples.',
      level3: 'Solid examples with some trade-offs.',
      level5: 'Rich, specific examples; weighs trade-offs and failure modes unprompted.',
    })),
  };
}

export const interviewPlanSuite: EvalSuite<InterviewPlanCase> = {
  id: 'interview-plan',
  description:
    'Interview plan generation (F08): business rules, must-have coverage, time budget, ' +
    'compliance and duplicate questions on made-up job descriptions.',
  promptIds: [PROMPT_IDS.interviewPlan, PROMPT_IDS.questionCompliance],
  cases: interviewPlanCases,
  caseId: (c) => c.id,
  caseTitle: (c) => `${c.job.title} (${c.job.seniority.toLowerCase()})`,

  async run(llm: LlmService, c: InterviewPlanCase): Promise<CaseOutcome> {
    const job = toJob(c);
    const skills = keySkills(job);
    const input = buildPlanInput(job, skills);
    const ctx = { orgId: EVAL_ORG_ID };

    // Same call as the worker: business rules go to the single repair turn; failing it throws.
    const { data: plan, repaired } = await llm.generateStructured<
      InterviewPlanInput,
      InterviewPlanOutput
    >(ctx, PROMPT_IDS.interviewPlan, input, { check: (p) => checkPlan(p, input) });

    const content = toTemplateContent(plan, skills);
    const complianceInput = buildComplianceInput(job.title, content);
    const { data: review } = await llm.generateStructured<
      QuestionComplianceInput,
      QuestionComplianceOutput
    >(ctx, PROMPT_IDS.questionCompliance, complianceInput, {
      check: (a) => checkComplianceAnswer(a, complianceInput),
    });
    const flags = complianceFlagsFor(
      content.sections.flatMap((s) => s.questions),
      review,
    );

    return {
      ...scorePlan(input, plan, repaired, flags),
      review: renderPlan(c, input, plan, flags),
    };
  },

  fake(c: InterviewPlanCase, provider: FakeLlmProvider) {
    const job = toJob(c);
    provider.script(PROMPT_IDS.interviewPlan, {
      toolInput: fakePlan(buildPlanInput(job, keySkills(job))),
    });
    provider.script(PROMPT_IDS.questionCompliance, { toolInput: { flags: [] } });
  },
};
