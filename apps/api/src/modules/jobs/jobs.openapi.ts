import { API_V1_PREFIX } from '@aiinterviewer/shared';
import { z } from 'zod';

import { errorResponse, type OpenAPIRegistry } from '../../lib/openapi-common';

import {
  changeJobStatusRequestSchema,
  createJobRequestSchema,
  idParamSchema,
  jobListItemSchema,
  jobSchema,
  listJobsQuerySchema,
  paginatedResponseSchema,
  replaceJobSkillsRequestSchema,
  updateJobRequestSchema,
} from './jobs.schemas';
import { suggestSkillsResponseSchema } from '@aiinterviewer/shared';

const job = jobSchema.meta({ id: 'Job' });
const jobList = paginatedResponseSchema(jobListItemSchema.meta({ id: 'JobListItem' })).meta({
  id: 'JobList',
});
const createJob = createJobRequestSchema.meta({ id: 'CreateJobRequest' });
const updateJob = updateJobRequestSchema.meta({ id: 'UpdateJobRequest' });
const changeStatus = changeJobStatusRequestSchema.meta({ id: 'ChangeJobStatusRequest' });
const replaceSkills = replaceJobSkillsRequestSchema.meta({ id: 'ReplaceJobSkillsRequest' });
const upload = z
  .object({ file: z.string().meta({ format: 'binary', description: 'PDF or DOCX, max 5 MB' }) })
  .meta({ id: 'JobDescriptionUpload' });

const suggestions = suggestSkillsResponseSchema.meta({ id: 'SuggestSkillsResponse' });

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const jobResponse = { description: 'The job', ...json(job) };
const authErrors = { 401: errorResponse('Not signed in') };
const writeErrors = {
  ...authErrors,
  403: errorResponse('Requires ADMIN or RECRUITER'),
  404: errorResponse('No such job in your organisation'),
};

export function registerJobsOpenApi(registry: OpenAPIRegistry): void {
  const path = (p = '') => `${API_V1_PREFIX}/jobs${p}`;
  const tags = ['Jobs'];
  const params = idParamSchema;

  registry.registerPath({
    method: 'get',
    path: path(),
    tags,
    summary: 'List jobs (filter by status, search title/department/location)',
    request: { query: listJobsQuerySchema },
    responses: { 200: { description: 'Jobs', ...json(jobList) }, ...authErrors },
  });
  registry.registerPath({
    method: 'post',
    path: path(),
    tags,
    summary: 'Create a job (starts as DRAFT)',
    request: { body: json(createJob) },
    responses: { 201: jobResponse, 400: errorResponse('Validation failed'), ...writeErrors },
  });
  registry.registerPath({
    method: 'get',
    path: path('/{id}'),
    tags,
    summary: 'Job detail with skills, interview settings and JD file',
    request: { params },
    responses: { 200: jobResponse, ...authErrors, 404: errorResponse('Not found') },
  });
  registry.registerPath({
    method: 'patch',
    path: path('/{id}'),
    tags,
    summary: 'Update job fields and/or interview settings',
    request: { params, body: json(updateJob) },
    responses: { 200: jobResponse, ...writeErrors, 409: errorResponse('Job is archived') },
  });
  registry.registerPath({
    method: 'post',
    path: path('/{id}/status'),
    tags,
    summary:
      'Lifecycle transition: DRAFT→OPEN|ARCHIVED, OPEN→CLOSED, CLOSED→OPEN|ARCHIVED, ARCHIVED→CLOSED',
    request: { params, body: json(changeStatus) },
    responses: {
      200: jobResponse,
      ...writeErrors,
      409: errorResponse('Illegal transition, or job not ready to open (details.blockers)'),
    },
  });
  registry.registerPath({
    method: 'put',
    path: path('/{id}/skills'),
    tags,
    summary: 'Replace the whole skills list atomically',
    request: { params, body: json(replaceSkills) },
    responses: {
      200: jobResponse,
      ...writeErrors,
      409: errorResponse('Archived, or empty on an open job'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: path('/{id}/jd-upload'),
    tags,
    summary: 'Upload a PDF/DOCX job description; its text replaces the job description',
    request: { params, body: { content: { 'multipart/form-data': { schema: upload } } } },
    responses: {
      200: jobResponse,
      400: errorResponse('Not a PDF/DOCX, unreadable, or no text'),
      413: errorResponse('Larger than 5 MB'),
      ...writeErrors,
    },
  });
  registry.registerPath({
    method: 'get',
    path: path('/{id}/jd-file'),
    tags,
    summary: 'Download the uploaded job description file',
    request: { params },
    responses: {
      200: {
        description: 'The original file',
        content: { 'application/octet-stream': { schema: z.string() } },
      },
      ...authErrors,
      404: errorResponse('No file'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: path('/{id}/extract-skills'),
    tags,
    summary: 'AI skill suggestions from the job description (nothing is saved)',
    request: { params },
    responses: {
      200: { description: 'Suggested skills', ...json(suggestions) },
      ...writeErrors,
      402: errorResponse('Monthly AI usage limit reached'),
      409: errorResponse('No job description, or the job is archived'),
      503: errorResponse('AI service unavailable or not configured'),
    },
  });
}
