// Request/response contracts live in packages/shared so the web app uses the same rules.
export {
  changeJobStatusRequestSchema,
  createJobRequestSchema,
  idParamSchema,
  jobListItemSchema,
  jobSchema,
  listJobsQuerySchema,
  paginatedResponseSchema,
  replaceJobSkillsRequestSchema,
  updateJobRequestSchema,
} from '@aiinterviewer/shared';
