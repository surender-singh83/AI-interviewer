import {
  API_V1_PREFIX,
  applicationSchema,
  candidateListItemSchema,
  candidateSchema,
  candidateSessionSchema,
  changeApplicationStatusRequestSchema,
  consentRequestSchema,
  createApplicationRequestSchema,
  createApplicationResponseSchema,
  createCandidateRequestSchema,
  idParamSchema,
  importCandidatesQuerySchema,
  importCandidatesResponseSchema,
  inviteTokenParamSchema,
  jobIdParamSchema,
  listApplicationsQuerySchema,
  listCandidatesQuerySchema,
  paginatedResponseSchema,
  publicInviteSchema,
  updateCandidateRequestSchema,
} from '@aiinterviewer/shared';
import { z } from 'zod';

import { errorResponse, type OpenAPIRegistry } from '../../lib/openapi-common';

// F06: candidates, job pipelines, interview invites and the candidate-facing routes.

const candidate = candidateSchema.meta({ id: 'Candidate' });
const candidateList = paginatedResponseSchema(
  candidateListItemSchema.meta({ id: 'CandidateListItem' }),
).meta({ id: 'CandidateList' });
const application = applicationSchema.meta({ id: 'Application' });
const applicationList = paginatedResponseSchema(application).meta({ id: 'ApplicationList' });
const createCandidate = createCandidateRequestSchema.meta({ id: 'CreateCandidateRequest' });
const updateCandidate = updateCandidateRequestSchema.meta({ id: 'UpdateCandidateRequest' });
const createApplication = createApplicationRequestSchema.meta({
  id: 'CreateApplicationRequest',
});
const createApplicationResponse = createApplicationResponseSchema.meta({
  id: 'CreateApplicationResponse',
});
const changeStatus = changeApplicationStatusRequestSchema.meta({
  id: 'ChangeApplicationStatusRequest',
});
const importResponse = importCandidatesResponseSchema.meta({ id: 'ImportCandidatesResponse' });
const publicInvite = publicInviteSchema.meta({ id: 'PublicInvite' });
const consent = consentRequestSchema.meta({ id: 'ConsentRequest' });
const session = candidateSessionSchema.meta({ id: 'CandidateSession' });
const fileUpload = (id: string, description: string) =>
  z.object({ file: z.string().meta({ format: 'binary', description }) }).meta({ id });
const resumeUpload = fileUpload('ResumeUpload', 'PDF or DOCX, max 5 MB');
const csvUpload = fileUpload(
  'CandidateCsvUpload',
  'UTF-8 CSV with firstName, lastName, email and optional phone columns; max 500 rows, 1 MB',
);

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const multipart = <T>(schema: T) => ({ content: { 'multipart/form-data': { schema } } });
const authErrors = { 401: errorResponse('Not signed in') };
const writeErrors = {
  ...authErrors,
  403: errorResponse('Requires ADMIN or RECRUITER'),
  404: errorResponse('Not found in your organisation'),
};

export function registerCandidatesOpenApi(registry: OpenAPIRegistry): void {
  const v1 = (p: string) => `${API_V1_PREFIX}${p}`;
  const params = idParamSchema;

  // --- Candidates ---
  let tags = ['Candidates'];
  registry.registerPath({
    method: 'get',
    path: v1('/candidates'),
    tags,
    summary: 'List candidates (search name/email)',
    request: { query: listCandidatesQuerySchema },
    responses: { 200: { description: 'Candidates', ...json(candidateList) }, ...authErrors },
  });
  registry.registerPath({
    method: 'post',
    path: v1('/candidates'),
    tags,
    summary: 'Create a candidate',
    request: { body: json(createCandidate) },
    responses: {
      201: { description: 'The candidate', ...json(candidate) },
      ...writeErrors,
      409: errorResponse('Email already used by another candidate'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: v1('/candidates/{id}'),
    tags,
    summary: 'Candidate detail: contact, resume text, applications and invite history',
    request: { params },
    responses: { 200: { description: 'The candidate', ...json(candidate) }, ...writeErrors },
  });
  registry.registerPath({
    method: 'patch',
    path: v1('/candidates/{id}'),
    tags,
    summary: 'Update contact details',
    request: { params, body: json(updateCandidate) },
    responses: {
      200: { description: 'The candidate', ...json(candidate) },
      ...writeErrors,
      409: errorResponse('Email already used by another candidate'),
    },
  });
  registry.registerPath({
    method: 'delete',
    path: v1('/candidates/{id}'),
    tags,
    summary: 'Erase a candidate and all their data (applications, invites, consents, resume)',
    request: { params },
    responses: { 204: { description: 'Erased' }, ...writeErrors },
  });
  registry.registerPath({
    method: 'post',
    path: v1('/candidates/{id}/resume'),
    tags,
    summary: 'Upload (or replace) the resume; its text is extracted',
    request: { params, body: multipart(resumeUpload) },
    responses: {
      200: { description: 'The candidate', ...json(candidate) },
      400: errorResponse('Not a readable PDF/DOCX'),
      ...writeErrors,
      413: errorResponse('Larger than 5 MB'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: v1('/candidates/{id}/resume'),
    tags,
    summary: 'Download the resume',
    request: { params },
    responses: { 200: { description: 'The file' }, ...writeErrors },
  });

  // --- Pipeline ---
  tags = ['Applications'];
  const jobParams = jobIdParamSchema;
  registry.registerPath({
    method: 'get',
    path: v1('/jobs/{jobId}/applications'),
    tags,
    summary: "A job's pipeline (filter by status, search candidate)",
    request: { params: jobParams, query: listApplicationsQuerySchema },
    responses: {
      200: { description: 'Applications', ...json(applicationList) },
      ...authErrors,
      404: errorResponse('No such job'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: v1('/jobs/{jobId}/applications'),
    tags,
    summary: 'Add an existing or new candidate to the job (existing email is reused)',
    request: { params: jobParams, body: json(createApplication) },
    responses: {
      201: { description: 'Added', ...json(createApplicationResponse) },
      ...writeErrors,
      409: errorResponse('Already in this job, or the job is archived'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: v1('/jobs/{jobId}/candidates/import'),
    tags,
    summary: 'Import candidates from CSV (upsert by email); dryRun=true only previews',
    request: { params: jobParams, query: importCandidatesQuerySchema, body: multipart(csvUpload) },
    responses: {
      200: { description: 'Per-row results', ...json(importResponse) },
      400: errorResponse('Malformed CSV or missing columns'),
      ...writeErrors,
    },
  });
  registry.registerPath({
    method: 'post',
    path: v1('/applications/{id}/status'),
    tags,
    summary: 'Manual status change (reject / advance)',
    request: { params, body: json(changeStatus) },
    responses: {
      200: { description: 'The application', ...json(application) },
      ...writeErrors,
      409: errorResponse('Transition not allowed'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: v1('/applications/{id}/invite'),
    tags,
    summary: 'Send or resend the interview invite (resend revokes the previous link)',
    request: { params },
    responses: {
      200: { description: 'The application', ...json(application) },
      ...writeErrors,
      409: errorResponse('Job not open, or candidate not invitable'),
      503: errorResponse('Invite saved but the email failed'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: v1('/applications/{id}/invite/revoke'),
    tags,
    summary: 'Revoke the active invite',
    request: { params },
    responses: {
      200: { description: 'The application', ...json(application) },
      ...writeErrors,
      409: errorResponse('No active invite'),
    },
  });

  // --- Candidate-facing ---
  tags = ['Candidate interview'];
  const tokenParams = inviteTokenParamSchema;
  registry.registerPath({
    method: 'get',
    path: v1('/public/invites/{token}'),
    tags,
    summary: 'Check an interview link (state VALID with interview info, or why it cannot be used)',
    request: { params: tokenParams },
    responses: { 200: { description: 'Link state', ...json(publicInvite) } },
  });
  registry.registerPath({
    method: 'post',
    path: v1('/public/invites/{token}/consent'),
    tags,
    summary: 'Accept the consent text; uses up the link and sets the candidate session cookie',
    request: { params: tokenParams, body: json(consent) },
    responses: {
      201: { description: 'Session started', ...json(session) },
      400: errorResponse('Consent not accepted'),
      409: errorResponse('Link not usable, or consent text changed'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: v1('/session'),
    tags,
    summary: "The candidate's own interview (candidate session cookie)",
    responses: {
      200: { description: 'Session', ...json(session) },
      401: errorResponse('No or ended session'),
    },
  });
}
