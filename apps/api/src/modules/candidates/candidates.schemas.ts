// Request/response contracts live in packages/shared so the web app uses the same rules.
export {
  candidateListItemSchema,
  candidateSchema,
  createCandidateRequestSchema,
  idParamSchema,
  listCandidatesQuerySchema,
  paginatedResponseSchema,
  updateCandidateRequestSchema,
} from '@aiinterviewer/shared';
