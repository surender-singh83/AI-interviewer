import { API_V1_PREFIX } from '@aiinterviewer/shared';

import { errorResponse, type OpenAPIRegistry } from '../../lib/openapi-common';

import {
  evaluationSchema,
  idParamSchema,
  overrideSkillScoreRequestSchema,
} from './evaluations.schemas';

const evaluation = evaluationSchema.meta({ id: 'Evaluation' });
const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });

export function registerEvaluationsOpenApi(registry: OpenAPIRegistry): void {
  const tags = ['Evaluations'];

  registry.registerPath({
    method: 'get',
    path: `${API_V1_PREFIX}/applications/{id}/evaluation`,
    tags,
    summary:
      "The application's current AI-assisted evaluation: skill scores with verified evidence, overall score and recommendation (decision support only; requires human review)",
    request: { params: idParamSchema },
    responses: {
      200: { description: 'Current (newest) evaluation', ...json(evaluation) },
      401: errorResponse('Not signed in'),
      404: errorResponse('No such application in your organisation, or not evaluated yet'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/applications/{id}/evaluation/rerun`,
    tags,
    summary:
      'Evaluate the latest interview again as a new evaluation (e.g. after a prompt update). Also evaluates an abandoned interview, which is never evaluated automatically. Poll GET until COMPLETED or FAILED.',
    request: { params: idParamSchema },
    responses: {
      202: { description: 'Evaluation queued (status PENDING)', ...json(evaluation) },
      401: errorResponse('Not signed in'),
      403: errorResponse('Requires ADMIN or RECRUITER'),
      404: errorResponse('No such application in your organisation'),
      409: errorResponse('No finished interview, or an evaluation is already running'),
      503: errorResponse('The evaluation could not be queued; try again'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${API_V1_PREFIX}/skill-scores/{id}/override`,
    tags,
    summary:
      'Change a skill score with a reason. Audited (who, when, old and new score, why); the overall score and recommendation are recomputed.',
    request: {
      params: idParamSchema,
      body: json(overrideSkillScoreRequestSchema),
    },
    responses: {
      200: { description: 'The updated evaluation', ...json(evaluation) },
      400: errorResponse('Invalid score or reason, or the score is unchanged'),
      401: errorResponse('Not signed in'),
      403: errorResponse('Requires ADMIN or RECRUITER'),
      404: errorResponse('No such skill score in your organisation'),
      409: errorResponse('Not the current completed evaluation, or the score changed meanwhile'),
    },
  });
}
