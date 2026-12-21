import { z } from 'zod';

import { emailSchema, emailTokenSchema, paginationQuerySchema } from './auth';
import { fileAssetSummarySchema, interviewLanguageSchema, jobStatusSchema } from './jobs';

// F06 — candidates, applications (a candidate in a job's pipeline) and interview invites.

export const APPLICATION_STATUSES = [
  'NEW',
  'INVITED',
  'IN_PROGRESS',
  'COMPLETED',
  'EVALUATED',
  'REJECTED',
  'ADVANCED',
  'EXPIRED',
] as const;
export const applicationStatusSchema = z.enum(APPLICATION_STATUSES);
export type ApplicationStatus = z.infer<typeof applicationStatusSchema>;

/**
 * Status changes a recruiter may make by hand. The rest are driven by the system: invites move
 * NEW/EXPIRED → INVITED, an unused invite past its expiry → EXPIRED, the live interview (F09)
 * → IN_PROGRESS → COMPLETED, and evaluation (F10) → EVALUATED.
 */
export const APPLICATION_STATUS_TRANSITIONS: Record<
  ApplicationStatus,
  readonly ApplicationStatus[]
> = {
  NEW: ['REJECTED'],
  INVITED: ['REJECTED'],
  EXPIRED: ['REJECTED'],
  IN_PROGRESS: [],
  COMPLETED: ['ADVANCED', 'REJECTED'],
  EVALUATED: ['ADVANCED', 'REJECTED'],
  ADVANCED: ['REJECTED'],
  REJECTED: [],
};

export function canTransitionApplication(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return APPLICATION_STATUS_TRANSITIONS[from].includes(to);
}

/** Statuses from which an interview invite can be sent (or resent). */
export const INVITABLE_APPLICATION_STATUSES: readonly ApplicationStatus[] = [
  'NEW',
  'INVITED',
  'EXPIRED',
];

export const RESUME_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const RESUME_TEXT_MAX_LENGTH = 50_000;

// --- Candidates ---

const requiredName = (label: string) =>
  z.string().trim().min(1, `Enter a ${label}`).max(80, 'Use at most 80 characters');

/** Optional phone number: digits with common separators; blank input is stored as null. */
export const phoneSchema = z
  .string()
  .trim()
  .max(30, 'Use at most 30 characters')
  .refine((v) => v === '' || /^\+?[\d\s().-]{5,30}$/.test(v), 'Enter a valid phone number')
  .nullish()
  .transform((v) => v || null);

export const candidateInputSchema = z.object({
  firstName: requiredName('first name'),
  lastName: requiredName('last name'),
  email: emailSchema,
  phone: phoneSchema,
});
export type CandidateInput = z.input<typeof candidateInputSchema>;

export const createCandidateRequestSchema = candidateInputSchema;
export type CreateCandidateRequest = z.input<typeof createCandidateRequestSchema>;

export const updateCandidateRequestSchema = candidateInputSchema
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    error: 'Provide at least one field to update',
  });
export type UpdateCandidateRequest = z.input<typeof updateCandidateRequestSchema>;

const searchSchema = z
  .string()
  .trim()
  .max(100)
  .optional()
  .transform((v) => v || undefined);

export const listCandidatesQuerySchema = paginationQuerySchema.extend({ search: searchSchema });
export type ListCandidatesQuery = z.infer<typeof listCandidatesQuerySchema>;

export const candidateListItemSchema = z.object({
  id: z.uuid(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.email(),
  phone: z.string().nullable(),
  hasResume: z.boolean(),
  applicationCount: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type CandidateListItem = z.infer<typeof candidateListItemSchema>;

// --- Interview invites ---

export const INVITE_STATES = ['ACTIVE', 'EXPIRED', 'USED', 'REVOKED'] as const;
export const inviteStateSchema = z.enum(INVITE_STATES);
export type InviteState = z.infer<typeof inviteStateSchema>;

export const interviewInviteSchema = z.object({
  id: z.uuid(),
  state: inviteStateSchema,
  sentAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime(),
  openedAt: z.iso.datetime().nullable(),
  usedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type InterviewInvite = z.infer<typeof interviewInviteSchema>;

// --- Applications (pipeline) ---

export const applicationSchema = z.object({
  id: z.uuid(),
  jobId: z.uuid(),
  status: applicationStatusSchema,
  candidate: z.object({
    id: z.uuid(),
    firstName: z.string(),
    lastName: z.string(),
    email: z.email(),
    hasResume: z.boolean(),
  }),
  /** The most recent invite, if any. */
  invite: interviewInviteSchema.nullable(),
  consentedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Application = z.infer<typeof applicationSchema>;

/** Attach an existing candidate, or create one (an existing candidate with that email is reused). */
export const createApplicationRequestSchema = z
  .object({
    candidateId: z.uuid().optional(),
    candidate: candidateInputSchema.optional(),
  })
  .refine((v) => (v.candidateId === undefined) !== (v.candidate === undefined), {
    error: 'Provide either candidateId or candidate',
  });
export type CreateApplicationRequest = z.input<typeof createApplicationRequestSchema>;

export const createApplicationResponseSchema = z.object({
  application: applicationSchema,
  /** False when a candidate with the same email already existed and was reused. */
  candidateCreated: z.boolean(),
});
export type CreateApplicationResponse = z.infer<typeof createApplicationResponseSchema>;

export const listApplicationsQuerySchema = paginationQuerySchema.extend({
  status: applicationStatusSchema.optional(),
  search: searchSchema,
});
export type ListApplicationsQuery = z.infer<typeof listApplicationsQuerySchema>;

export const changeApplicationStatusRequestSchema = z.object({
  status: applicationStatusSchema,
});
export type ChangeApplicationStatusRequest = z.infer<typeof changeApplicationStatusRequestSchema>;

export const jobIdParamSchema = z.object({ jobId: z.uuid({ error: 'Invalid id' }) });

/** Candidate detail (recruiters): contact info, resume and every application with its invites. */
export const candidateSchema = candidateListItemSchema.omit({ applicationCount: true }).extend({
  resume: fileAssetSummarySchema.nullable(),
  resumeText: z.string().nullable(),
  applications: z.array(
    z.object({
      id: z.uuid(),
      status: applicationStatusSchema,
      job: z.object({ id: z.uuid(), title: z.string(), status: jobStatusSchema }),
      invites: z.array(interviewInviteSchema),
      consentedAt: z.iso.datetime().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
});
export type Candidate = z.infer<typeof candidateSchema>;

// --- CSV import ---

export const CSV_IMPORT_MAX_BYTES = 1024 * 1024;
export const CSV_IMPORT_MAX_ROWS = 500;
/** Recognised CSV columns (header names are matched ignoring case, spaces and underscores). */
export const CSV_IMPORT_COLUMNS = ['firstName', 'lastName', 'email', 'phone'] as const;

export const importCandidatesQuerySchema = z.object({
  /** Validate and report without saving anything (the UI preview). */
  dryRun: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export const importRowResultSchema = z.object({
  /** 1-based line number in the file, counting the header as line 1. */
  line: z.number().int(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  email: z.string().nullable(),
  outcome: z.enum(['CREATE', 'UPDATE', 'ERROR']),
  /** The candidate is already in this job (kept, not duplicated). */
  alreadyInJob: z.boolean(),
  errors: z.array(z.object({ field: z.string(), message: z.string() })),
});
export type ImportRowResult = z.infer<typeof importRowResultSchema>;

export const importCandidatesResponseSchema = z.object({
  dryRun: z.boolean(),
  summary: z.object({
    total: z.number().int(),
    valid: z.number().int(),
    invalid: z.number().int(),
    created: z.number().int(),
    updated: z.number().int(),
    addedToJob: z.number().int(),
  }),
  rows: z.array(importRowResultSchema),
});
export type ImportCandidatesResponse = z.infer<typeof importCandidatesResponseSchema>;

// --- Public (candidate-facing) ---

/**
 * Version of the consent text the candidate accepts. Bump it whenever CONSENT_TEXT changes so
 * consent records show exactly what was agreed to. The wording is a draft pending legal review
 * (F06 §8).
 */
export const CONSENT_VERSION = '2026-12-draft-2';
export const CONSENT_TEXT = [
  'This interview is conducted by an AI interviewer in a text chat. Your answers are recorded as a transcript.',
  'We also note when you leave the interview tab and when you paste text into an answer (only that it happened and how long, never the pasted text). The hiring team can see these notes.',
  'The AI produces scores and notes to support the hiring team. People at the company review them and make every decision.',
  'You will not be asked about, or assessed on, personal characteristics such as age, gender, religion, ethnicity, marital status or disability.',
  'Your data is used only for this application and you can ask the company to delete it.',
] as const;

export const inviteTokenParamSchema = z.object({ token: emailTokenSchema });

export const publicInviteSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('VALID'),
    candidateFirstName: z.string(),
    jobTitle: z.string(),
    orgName: z.string(),
    durationMinutes: z.number().int(),
    maxQuestions: z.number().int(),
    language: interviewLanguageSchema,
    expiresAt: z.iso.datetime(),
    consentVersion: z.string(),
  }),
  // Unusable links reveal nothing about the job or the candidate.
  z.object({ state: z.literal('USED') }),
  z.object({ state: z.literal('EXPIRED') }),
  z.object({ state: z.literal('REVOKED') }),
  z.object({ state: z.literal('INVALID') }),
]);
export type PublicInvite = z.infer<typeof publicInviteSchema>;

export const consentRequestSchema = z.object({
  consentVersion: z.string().max(50),
  accepted: z.literal(true, { error: 'Please accept to continue' }),
});
export type ConsentRequest = z.infer<typeof consentRequestSchema>;

/** `GET /session`: the candidate's own interview, as seen with the candidate session cookie. */
export const candidateSessionSchema = z.object({
  applicationId: z.uuid(),
  status: applicationStatusSchema,
  candidateFirstName: z.string(),
  jobTitle: z.string(),
  orgName: z.string(),
  durationMinutes: z.number().int(),
  maxQuestions: z.number().int(),
  language: interviewLanguageSchema,
});
export type CandidateSession = z.infer<typeof candidateSessionSchema>;
