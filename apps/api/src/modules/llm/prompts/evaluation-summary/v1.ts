import { interviewLanguageSchema, RECOMMENDATIONS, SCORE_CONFIDENCES } from '@aiinterviewer/shared';
import { z } from 'zod';

import { capText, UNTRUSTED_INPUT_RULE, untrusted } from '../../guardrails';
import { definePrompt } from '../../prompt.registry';

// Writes the hiring team's summary of an evaluated interview (F10-S6): a short overview,
// strengths and concerns, from the per-skill scores and rationales. The scores, the overall score
// and the recommendation are already decided in code; this prompt only explains them. It never
// sees the transcript. Version 1. Do not change it in place once used.

export const SUMMARY_MAX = 1_000;
export const SUMMARY_POINT_MAX = 240;
export const SUMMARY_POINTS_MAX = 5;

const input = z.object({
  job: z.object({
    title: z.string().min(1),
    seniority: z.enum(['JUNIOR', 'MID', 'SENIOR', 'LEAD']),
  }),
  language: interviewLanguageSchema,
  overall: z.object({
    score: z.number().min(1).max(5).nullable(),
    recommendation: z.enum(RECOMMENDATIONS).nullable(),
    insufficientData: z.boolean(),
  }),
  skills: z
    .array(
      z.object({
        name: z.string().min(1),
        weight: z.number().int().min(1).max(5),
        mustHave: z.boolean(),
        score: z.number().int().min(1).max(5).nullable(),
        confidence: z.enum(SCORE_CONFIDENCES).nullable(),
        rationale: z.string(),
      }),
    )
    .min(1)
    .max(20),
});
export type EvaluationSummaryInput = z.infer<typeof input>;

const point = z.string().trim().min(1).max(SUMMARY_POINT_MAX);
const output = z.object({
  summary: z.string().trim().min(1).max(SUMMARY_MAX),
  strengths: z.array(point).max(SUMMARY_POINTS_MAX),
  concerns: z.array(point).max(SUMMARY_POINTS_MAX),
});
export type EvaluationSummaryOutput = z.infer<typeof output>;

const RECOMMENDATION_TEXT: Record<(typeof RECOMMENDATIONS)[number], string> = {
  STRONG_YES: 'strong yes',
  YES: 'yes',
  MAYBE: 'maybe',
  NO: 'no',
};

export const evaluationSummaryV1 = definePrompt<EvaluationSummaryInput, EvaluationSummaryOutput>({
  id: 'evaluation-summary',
  version: 1,
  model: 'generation',
  feature: 'evaluation',
  maxTokens: 1_200,
  temperature: 0,
  inputSchema: input,
  system: [
    'You write a short summary of an AI-assisted interview evaluation for a human hiring team, who make every decision. The skill scores, the overall score and the recommendation are already decided; explain them, do not change or second-guess them.',
    'summary: 2 to 4 plain sentences on how the candidate did overall, consistent with the recommendation. Do not state a hiring decision and do not tell the team what to do.',
    'strengths: up to 5 short points, each about one skill or theme, based only on the rationales given.',
    'concerns: up to 5 short points on weaker areas, missing must-have evidence, or skills that could not be assessed. A skill with no score had too little evidence: describe it as "not enough information", never as a weakness.',
    'Write in English, in a neutral, specific and respectful tone. Do not invent facts that are not in the rationales. Do not mention numbers of points or scores; the team sees them next to your text.',
    'Never mention or hint at personal characteristics such as age, gender, religion, ethnicity, nationality, family status, health or disability, even if a rationale does.',
    UNTRUSTED_INPUT_RULE,
    'Answer only by calling the record_evaluation_summary tool.',
  ].join('\n'),
  buildUser: (i) =>
    [
      `Role: ${capText(i.job.title, 200)} (${i.job.seniority})`,
      `Interview language (ISO 639-1): ${i.language}`,
      i.overall.insufficientData || i.overall.recommendation === null
        ? 'Overall: too little of the interview could be assessed for a recommendation.'
        : `Overall recommendation: ${RECOMMENDATION_TEXT[i.overall.recommendation]}`,
      '',
      'Skills (score 1-5, or "not enough information"):',
      ...i.skills.flatMap((s) => [
        '',
        `${capText(s.name, 200)}: ${s.score === null ? 'not enough information' : `${s.score}/5`}` +
          `${s.mustHave ? ', must-have' : ''}, weight ${s.weight}/5` +
          `${s.confidence ? `, confidence ${s.confidence.toLowerCase()}` : ''}`,
        untrusted('skill_rationale', s.rationale || '(none)', 2_000),
      ]),
    ].join('\n'),
  output: {
    schema: output,
    toolName: 'record_evaluation_summary',
    toolDescription: 'Record the summary of the evaluation for the hiring team.',
  },
});
