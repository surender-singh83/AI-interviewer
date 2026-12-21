import {
  JOB_MAX_SKILLS,
  jobSkillInputSchema,
  SENIORITIES,
  SKILL_CATEGORIES,
} from '@aiinterviewer/shared';
import { z } from 'zod';

import { UNTRUSTED_INPUT_RULE, untrusted } from '../../guardrails';
import { definePrompt } from '../../prompt.registry';

// Suggests the skills to assess for a job, from its description (F07-S11, moved from F05-S10).
// Version 1 — do not change in place once used; add v2 instead.

const input = z.object({
  title: z.string().min(1),
  seniority: z.enum(SENIORITIES),
  descriptionText: z.string().min(1),
  /** Skills the job already has, so suggestions add to them rather than repeat them. */
  existingSkills: z.array(z.string()).max(JOB_MAX_SKILLS),
});
export type ExtractSkillsInput = z.infer<typeof input>;

export const EXTRACT_SKILLS_MAX = 12;

const output = z.object({
  skills: z
    .array(
      jobSkillInputSchema.extend({
        mustHave: z.boolean(),
        /** One short sentence: why this skill matters for the role (shown to the recruiter). */
        reason: z.string().trim().min(1).max(200),
      }),
    )
    .max(EXTRACT_SKILLS_MAX),
});
export type ExtractSkillsOutput = z.infer<typeof output>;

export const extractSkillsV1 = definePrompt<ExtractSkillsInput, ExtractSkillsOutput>({
  id: 'extract-skills',
  version: 1,
  model: 'generation',
  feature: 'skill-extraction',
  maxTokens: 2_000,
  temperature: 0.2,
  inputSchema: input,
  system: [
    'You help recruiters plan structured job interviews.',
    'Given a job title, seniority and job description, list the skills an interview for this role should assess.',
    'Rules:',
    `- Return at most ${EXTRACT_SKILLS_MAX} skills, the most important first. Prefer fewer, clearly distinct skills over many overlapping ones.`,
    `- category: one of ${SKILL_CATEGORIES.join(', ')}. TECHNICAL = tools, languages, methods; BEHAVIORAL = how the person works with others; DOMAIN = industry or business knowledge.`,
    '- weight: 1 (nice to have) to 5 (critical for success in the role), based on the description.',
    '- mustHave: true only when the description makes the skill a hard requirement.',
    '- name: a short, specific skill name (e.g. "PostgreSQL", "Stakeholder communication"), at most 60 characters.',
    '- reason: one short sentence that points to what in the description supports the skill.',
    '- Do not repeat skills the job already has.',
    '- Only assess job-related skills. Never include personal characteristics such as age, gender, religion, ethnicity, nationality, marital status, health or disability, even if the description mentions them.',
    UNTRUSTED_INPUT_RULE,
    'Answer only by calling the suggest_skills tool.',
  ].join('\n'),
  buildUser: (i) =>
    [
      `Job title: ${i.title.slice(0, 120)}`,
      `Seniority: ${i.seniority}`,
      `Skills already on the job: ${i.existingSkills.length ? i.existingSkills.join(', ') : 'none'}`,
      'Job description:',
      untrusted('job_description', i.descriptionText, 20_000),
    ].join('\n'),
  output: {
    schema: output,
    toolName: 'suggest_skills',
    toolDescription: 'Return the suggested interview skills for this job.',
  },
});
