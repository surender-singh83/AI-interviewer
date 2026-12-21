// Request/response contracts live in packages/shared so the web app uses the same rules.
export {
  applicationSchema,
  changeApplicationStatusRequestSchema,
  createApplicationRequestSchema,
  createApplicationResponseSchema,
  idParamSchema,
  importCandidatesQuerySchema,
  importCandidatesResponseSchema,
  jobIdParamSchema,
  listApplicationsQuerySchema,
  paginatedResponseSchema,
} from '@aiinterviewer/shared';
