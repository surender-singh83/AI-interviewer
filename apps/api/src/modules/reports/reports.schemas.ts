// Request/response contracts live in packages/shared so the web app uses the same rules.
export {
  candidateReportSchema,
  dashboardSummarySchema,
  idParamSchema,
  jobIdParamSchema,
  jobResultsQuerySchema,
  jobResultsSchema,
  paginatedResponseSchema,
  reviewQueueItemSchema,
  reviewQueueQuerySchema,
} from '@aiinterviewer/shared';
