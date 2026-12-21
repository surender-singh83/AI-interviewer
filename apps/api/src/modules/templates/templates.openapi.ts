import { API_V1_PREFIX } from '@aiinterviewer/shared';

import { errorResponse, type OpenAPIRegistry } from '../../lib/openapi-common';

import {
  approveTemplateRequestSchema,
  idParamSchema,
  jobIdParamSchema,
  regenerateQuestionRequestSchema,
  templateListResponseSchema,
  templateQuestionParamsSchema,
  templateSchema,
  templateStatusResponseSchema,
  updateTemplateRequestSchema,
} from './templates.schemas';

const templateStatus = templateStatusResponseSchema.meta({ id: 'TemplateStatus' });
const template = templateSchema.meta({ id: 'InterviewTemplate' });
const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const body = <T>(schema: T) => ({ body: json(schema) });

export function registerTemplatesOpenApi(registry: OpenAPIRegistry): void {
  const tags = ['Interview templates'];
  const notDraft = errorResponse(
    'Not a draft (approved/superseded versions are locked), the job is archived, or the template changed meanwhile',
  );

  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/jobs/{jobId}/templates/generate`,
    tags,
    summary:
      'Start generating a new interview plan version (async). Poll the status until DRAFT or FAILED.',
    request: { params: jobIdParamSchema },
    responses: {
      202: { description: 'Generation queued (status GENERATING)', ...json(templateStatus) },
      401: errorResponse('Not signed in'),
      403: errorResponse('Requires ADMIN or RECRUITER'),
      404: errorResponse('No such job in your organisation'),
      409: errorResponse('Job archived, has no skills, or a plan is already being generated'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/jobs/{jobId}/templates`,
    tags,
    summary: "All versions of a job's interview template, newest first",
    request: { params: jobIdParamSchema },
    responses: {
      200: { description: 'Template versions', ...json(templateListResponseSchema) },
      401: errorResponse('Not signed in'),
      404: errorResponse('No such job in your organisation'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/templates/{id}/status`,
    tags,
    summary: 'Status of one interview template version (for polling during generation)',
    request: { params: idParamSchema },
    responses: {
      200: { description: 'Template status', ...json(templateStatus) },
      401: errorResponse('Not signed in'),
      404: errorResponse('No such template in your organisation'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/templates/{id}`,
    tags,
    summary: 'One template version with its sections, questions and rubric',
    request: { params: idParamSchema },
    responses: {
      200: { description: 'Template', ...json(template) },
      401: errorResponse('Not signed in'),
      404: errorResponse('No such template in your organisation'),
    },
  });
  registry.registerPath({
    method: 'patch',
    path: `${API_V1_PREFIX}/templates/{id}`,
    tags,
    summary:
      'Edit a draft: each list sent (sections, rubric) replaces that part in the order given. Changed questions are re-checked for compliance.',
    request: { params: idParamSchema, ...body(updateTemplateRequestSchema) },
    responses: {
      200: { description: 'Updated template', ...json(template) },
      400: errorResponse('Invalid content, unknown ids or skills'),
      401: errorResponse('Not signed in'),
      403: errorResponse('Requires ADMIN or RECRUITER'),
      404: errorResponse('No such template in your organisation'),
      409: notDraft,
      503: errorResponse('The compliance review is unavailable; nothing was changed'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/templates/{id}/questions/{questionId}/regenerate`,
    tags,
    summary: 'Replace one question of a draft with a new AI-written one',
    request: { params: templateQuestionParamsSchema, ...body(regenerateQuestionRequestSchema) },
    responses: {
      200: { description: 'Updated template', ...json(template) },
      401: errorResponse('Not signed in'),
      402: errorResponse('Monthly AI budget used up'),
      403: errorResponse('Requires ADMIN or RECRUITER'),
      404: errorResponse('No such template or question'),
      409: notDraft,
      503: errorResponse('AI unavailable or gave an unusable answer'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/templates/{id}/approve`,
    tags,
    summary:
      "Approve a draft. The job's previously approved version becomes SUPERSEDED; approved versions are immutable.",
    request: { params: idParamSchema, ...body(approveTemplateRequestSchema) },
    responses: {
      200: { description: 'Approved template', ...json(template) },
      401: errorResponse('Not signed in'),
      403: errorResponse('Requires ADMIN or RECRUITER'),
      404: errorResponse('No such template in your organisation'),
      409: errorResponse(
        'Not a draft, does not fit the job settings (details.problems), or has unacknowledged compliance flags (details.flaggedQuestions)',
      ),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/templates/{id}/drafts`,
    tags,
    summary: 'Start a new draft version as a copy of this one (how an approved plan is changed)',
    request: { params: idParamSchema },
    responses: {
      201: { description: 'New draft', ...json(template) },
      401: errorResponse('Not signed in'),
      403: errorResponse('Requires ADMIN or RECRUITER'),
      404: errorResponse('No such template in your organisation'),
      409: errorResponse('Source still generating or failed, or the job is archived'),
    },
  });
}
