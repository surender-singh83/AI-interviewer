// Request/response contracts live in packages/shared so the web app uses the same types.
// Re-export the ones this module needs; add API-only schemas (if any) here.
export {
  pingEchoRequestSchema,
  pingEchoResponseSchema,
  pingResponseSchema,
} from '@aiinterviewer/shared';
