import { API_V1_PREFIX } from '@aiinterviewer/shared';

import { errorResponse, type OpenAPIRegistry } from '../../lib/openapi-common';
import {
  createReviewNoteRequestSchema,
  recordDecisionRequestSchema,
  recordDecisionResponseSchema,
  reviewNoteListSchema,
  reviewNoteSchema,
} from '../reviews/reviews.schemas';

import {
  candidateReportSchema,
  dashboardSummarySchema,
  idParamSchema,
  jobIdParamSchema,
  jobResultsQuerySchema,
  jobResultsSchema,
  paginatedResponseSchema,
  reviewQueueItemSchema,
  reviewQueueQuerySchema,
} from './reports.schemas';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });

export function registerReportsOpenApi(registry: OpenAPIRegistry): void {
  const tags = ['Reports'];
  const signedOut = errorResponse('Not signed in');
  const recruiterOnly = errorResponse('Requires ADMIN or RECRUITER');

  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/dashboard/summary`,
    tags,
    summary:
      'Dashboard: KPI counts, applications per status, average overall score, recent activity and jobs needing attention',
    responses: {
      200: {
        description: 'Summary',
        ...json(dashboardSummarySchema.meta({ id: 'DashboardSummary' })),
      },
      401: signedOut,
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/dashboard/review-queue`,
    tags,
    summary: 'Interviewed candidates with no hiring decision yet, longest waiting first',
    request: { query: reviewQueueQuerySchema },
    responses: {
      200: { description: 'One page', ...json(paginatedResponseSchema(reviewQueueItemSchema)) },
      401: signedOut,
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/jobs/{jobId}/results`,
    tags,
    summary:
      'Interviewed candidates of a job with overall and per-skill scores; sort by overall, name, completion or one skill (missing scores last)',
    request: { params: jobIdParamSchema, query: jobResultsQuerySchema },
    responses: {
      200: {
        description: 'One page of results',
        ...json(jobResultsSchema.meta({ id: 'JobResults' })),
      },
      400: errorResponse('Invalid query (e.g. sort=skill without skillId)'),
      401: signedOut,
      404: errorResponse('No such job in your organisation, or the skill is not in the job'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/applications/{id}/report`,
    tags,
    summary:
      'Full candidate report: evaluation with evidence, transcript, session events, decisions and notes',
    request: { params: idParamSchema },
    responses: {
      200: {
        description: 'Report',
        ...json(candidateReportSchema.meta({ id: 'CandidateReport' })),
      },
      401: signedOut,
      404: errorResponse('No such application in your organisation'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/applications/{id}/report.pdf`,
    tags,
    summary: 'The candidate report as a PDF (internal fields such as model versions are left out)',
    request: { params: idParamSchema },
    responses: {
      200: {
        description: 'PDF file',
        content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
      },
      401: signedOut,
      404: errorResponse('No such application in your organisation'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/applications/{id}/decision`,
    tags,
    summary:
      'Record a hiring decision after the interview: ADVANCE and REJECT move the pipeline, HOLD keeps the status',
    request: { params: idParamSchema, body: json(recordDecisionRequestSchema) },
    responses: {
      201: { description: 'Decision recorded', ...json(recordDecisionResponseSchema) },
      400: errorResponse('Invalid decision or note'),
      401: signedOut,
      403: recruiterOnly,
      404: errorResponse('No such application in your organisation'),
      409: errorResponse('Interview not over, move not allowed, or changed meanwhile'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/applications/{id}/notes`,
    tags,
    summary: 'Review notes, oldest first',
    request: { params: idParamSchema },
    responses: {
      200: { description: 'Notes', ...json(reviewNoteListSchema) },
      401: signedOut,
      404: errorResponse('No such application in your organisation'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/applications/{id}/notes`,
    tags,
    summary: 'Add a review note',
    request: { params: idParamSchema, body: json(createReviewNoteRequestSchema) },
    responses: {
      201: { description: 'Note added', ...json(reviewNoteSchema) },
      400: errorResponse('Empty or too long'),
      401: signedOut,
      403: recruiterOnly,
      404: errorResponse('No such application in your organisation'),
    },
  });
}
