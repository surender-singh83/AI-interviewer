// Request/response contracts live in packages/shared so the web app uses the same rules.
export {
  approveTemplateRequestSchema,
  idParamSchema,
  jobIdParamSchema,
  regenerateQuestionRequestSchema,
  templateListResponseSchema,
  templateQuestionParamsSchema,
  templateSchema,
  templateStatusResponseSchema,
  updateTemplateRequestSchema,
} from '@aiinterviewer/shared';
