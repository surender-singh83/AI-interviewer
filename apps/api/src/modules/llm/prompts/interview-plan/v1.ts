import {
  INTERVIEW_DIFFICULTIES,
  interviewDifficultySchema,
  interviewLanguageSchema,
  JOB_DESCRIPTION_MAX_LENGTH,
  JOB_MAX_SKILLS,
  SENIORITIES,
  skillCategorySchema,
} from '@aiinterviewer/shared';
import { z } from 'zod';

import { UNTRUSTED_INPUT_RULE, untrusted } from '../../guardrails';
import { definePrompt } from '../../prompt.registry';

// Generates a job's interview plan: sections of seed questions mapped to its skills, plus a 1/3/5
// rubric per skill (F08-S2). Business rules the schema cannot express on its own (known skill
// keys, time budget, question cap, must-have coverage) are checked by the generation service (S3).
// Version 1 — do not change in place once used; add v2 instead.

/**
 * Skills are referenced by short keys (`S1`, `S2`, …) assigned by the caller, never by database
 * id or free-text name, so the model can only point at skills that exist.
 */
const skillKeySchema = z.string().regex(/^S\d{1,2}$/, 'Use a skill key such as S1');

const input = z.object({
  title: z.string().min(1),
  seniority: z.enum(SENIORITIES),
  /** May be empty: some jobs only have a skills list. */
  descriptionText: z.string().max(JOB_DESCRIPTION_MAX_LENGTH),
  skills: z
    .array(
      z.object({
        key: skillKeySchema,
        name: z.string().min(1),
        category: skillCategorySchema,
        weight: z.number().int().min(1).max(5),
        mustHave: z.boolean(),
      }),
    )
    .min(1)
    .max(JOB_MAX_SKILLS),
  settings: z.object({
    durationMinutes: z.number().int().min(10).max(120),
    maxQuestions: z.number().int().min(3).max(30),
    difficulty: interviewDifficultySchema,
    language: interviewLanguageSchema,
    allowFollowUps: z.boolean(),
  }),
});
export type InterviewPlanInput = z.infer<typeof input>;

export const INTERVIEW_PLAN_MAX_SECTIONS = 12;
export const INTERVIEW_PLAN_MAX_QUESTIONS_PER_SECTION = 10;

const text = (max: number) => z.string().trim().min(1).max(max);

/** Keeps a recruiter-written label on one table row. */
const oneLine = (value: string, max: number) => value.replace(/\s+/g, ' ').trim().slice(0, max);

const question = z.object({
  text: text(600),
  /** What the question is meant to find out (shown to the recruiter, used by F09/F10). */
  intent: text(300),
  difficulty: interviewDifficultySchema,
  /** Observable things a strong answer would contain. */
  expectedSignals: z.array(text(200)).min(1).max(6),
  /** Directions for follow-ups during the live interview (F09). */
  followUpHints: z.array(text(200)).max(4),
});

const section = z.object({
  /** The skill this section assesses, or null for a general section (e.g. warm-up). */
  skillKey: skillKeySchema.nullable(),
  title: text(120),
  timeBudgetMinutes: z.number().int().min(1).max(120),
  questions: z.array(question).min(1).max(INTERVIEW_PLAN_MAX_QUESTIONS_PER_SECTION),
});

const criterion = z.object({
  skillKey: skillKeySchema,
  /** What is being assessed for this skill. */
  description: text(400),
  level1: text(400),
  level3: text(400),
  level5: text(400),
});

const output = z
  .object({
    sections: z.array(section).min(1).max(INTERVIEW_PLAN_MAX_SECTIONS),
    rubric: z.array(criterion).min(1).max(JOB_MAX_SKILLS),
  })
  .superRefine((plan, ctx) => {
    const seen = new Set<string>();
    plan.rubric.forEach((c, index) => {
      if (seen.has(c.skillKey)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rubric', index, 'skillKey'],
          message: `Only one rubric criterion per skill (${c.skillKey} repeats)`,
        });
      }
      seen.add(c.skillKey);
    });
  });
export type InterviewPlanOutput = z.infer<typeof output>;

export const interviewPlanV1 = definePrompt<InterviewPlanInput, InterviewPlanOutput>({
  id: 'interview-plan',
  version: 1,
  model: 'generation',
  feature: 'template-generation',
  maxTokens: 8_000,
  temperature: 0.4,
  inputSchema: input,
  system: [
    'You design structured, fair job interviews. A text-based AI interviewer will ask your questions in a live chat, and a separate evaluator will score the answers with your rubric.',
    'Given a job and the skills to assess, produce an interview plan: ordered sections of seed questions, and one rubric criterion per skill.',
    'Rules:',
    '- Refer to skills only by their key (S1, S2, …). Never invent keys.',
    '- Every must-have skill gets its own section with at least one question. Cover the other skills in proportion to their weight (1 = nice to have, 5 = critical); low-weight skills may be left out if time is short.',
    '- You may add one short general section (skillKey null), such as a warm-up about recent work. Keep it to at most 10% of the time.',
    '- Section time budgets are whole minutes and must add up to no more than the interview duration. Allow about 3–5 minutes per question.',
    '- The total number of questions across all sections must not exceed the maximum given.',
    `- Each question has a difficulty (${INTERVIEW_DIFFICULTIES.join(', ')}). Centre on the target difficulty and match the seniority; vary it a little where useful.`,
    '- Questions are open-ended and answerable in writing, without code execution, diagrams or files. Prefer questions about real experience and concrete scenarios over trivia.',
    '- One question per item; no multi-part questions. Do not reveal the expected answer in the question.',
    '- intent: one sentence on what the question finds out. expectedSignals: observable things a strong answer contains. followUpHints: directions for probing deeper (leave empty when follow-ups are disabled).',
    '- Rubric: exactly one criterion for each skill you cover. level1, level3 and level5 describe concretely what a weak, adequate and strong answer looks like for this role and seniority.',
    '- Write questions, intents, signals, hints and rubric text in the interview language.',
    '- Only assess job-related skills. Never ask about, hint at or score personal characteristics such as age, gender, religion, ethnicity, nationality, marital or family status, pregnancy, health or disability, sexual orientation or political views, even if the job description mentions them.',
    UNTRUSTED_INPUT_RULE,
    'Answer only by calling the record_interview_plan tool.',
  ].join('\n'),
  buildUser: (i) =>
    [
      `Job title: ${i.title.slice(0, 120)}`,
      `Seniority: ${i.seniority}`,
      `Interview duration: ${i.settings.durationMinutes} minutes`,
      `Maximum questions: ${i.settings.maxQuestions}`,
      `Target difficulty: ${i.settings.difficulty}`,
      `Interview language (ISO 639-1): ${i.settings.language}`,
      `Follow-up questions: ${i.settings.allowFollowUps ? 'enabled' : 'disabled'}`,
      'Skills to assess (key | category | weight | must-have | name):',
      ...i.skills.map(
        (s) =>
          `${s.key} | ${s.category} | ${s.weight} | ${s.mustHave ? 'yes' : 'no'} | ${oneLine(s.name, 60)}`,
      ),
      'Job description:',
      i.descriptionText.trim()
        ? untrusted('job_description', i.descriptionText, JOB_DESCRIPTION_MAX_LENGTH)
        : '(none provided; rely on the title, seniority and skills)',
    ].join('\n'),
  output: {
    schema: output,
    toolName: 'record_interview_plan',
    toolDescription: 'Record the interview plan (sections, questions and rubric) for this job.',
  },
});
