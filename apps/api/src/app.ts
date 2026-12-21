import { API_V1_PREFIX } from '@aiinterviewer/shared';
import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';

import type { AppConfig } from './config';
import type { Logger } from './lib/logger';
import type { Mailer } from './lib/mailer';
import type { PrismaClient } from './lib/prisma';
import type { Redis } from './lib/redis';
import type { StorageService } from './lib/storage';
import type { LlmProvider } from './modules/llm/llm.types';
import { createAuthMiddleware } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { requestLogger } from './middleware/request-logger';
import { registerCostlyLimits } from './middleware/costly-limits';
import { docsSecurityHeaders, globalRateLimit, securityHeaders } from './middleware/security';
import { createApplicationsController } from './modules/applications/applications.controller';
import { createApplicationsRepository } from './modules/applications/applications.repository';
import {
  createApplicationsRouter,
  createJobApplicationsRouter,
} from './modules/applications/applications.routes';
import { createApplicationsService } from './modules/applications/applications.service';
import { createAuthController } from './modules/auth/auth.controller';
import { createAuthRateLimits } from './modules/auth/auth.rate-limit';
import { createAuthRepository } from './modules/auth/auth.repository';
import { createAuthRouter } from './modules/auth/auth.routes';
import { createAuthService } from './modules/auth/auth.service';
import { createCandidateAccessController } from './modules/candidate-access/candidate-access.controller';
import { createCandidateAccessRepository } from './modules/candidate-access/candidate-access.repository';
import {
  createCandidateSessionRouter,
  createPublicInvitesRouter,
} from './modules/candidate-access/candidate-access.routes';
import { createCandidateAuth } from './modules/candidate-access/candidate-access.middleware';
import { createCandidateAccessService } from './modules/candidate-access/candidate-access.service';
import { createCandidatesController } from './modules/candidates/candidates.controller';
import { createCandidatesRepository } from './modules/candidates/candidates.repository';
import { createCandidatesRouter } from './modules/candidates/candidates.routes';
import { createCandidatesService } from './modules/candidates/candidates.service';
import { createDocsRouter } from './modules/docs/docs.routes';
import { createHealthRouter } from './modules/health/health.routes';
import { createJobsController } from './modules/jobs/jobs.controller';
import { createJobsRepository } from './modules/jobs/jobs.repository';
import { createJobsRouter } from './modules/jobs/jobs.routes';
import { createJobsService } from './modules/jobs/jobs.service';
import { createLlmRouter } from './modules/llm/llm.routes';
import { createLlmService } from './modules/llm/llm.service';
import { createDefaultPromptRegistry } from './modules/llm/prompts';
import { createLlmUsageRepository } from './modules/llm/usage.repository';
import {
  createRedisSessionConnections,
  type SessionConnections,
} from './modules/sessions/sessions.connections';
import { createSessionsController } from './modules/sessions/sessions.controller';
import { createSessionsRepository } from './modules/sessions/sessions.repository';
import {
  createInterviewSessionRouter,
  SESSION_MESSAGE_BODY_LIMIT,
} from './modules/sessions/sessions.routes';
import { orchestratorConfigFrom } from './modules/sessions/session.orchestrator';
import { createSessionsService } from './modules/sessions/sessions.service';
import { createTemplatesController } from './modules/templates/templates.controller';
import type { TemplateGenerationJob, TemplateQueue } from './modules/templates/templates.queue';
import { createEvaluationsController } from './modules/evaluations/evaluations.controller';
import type {
  EvaluationAttempt,
  EvaluationJob,
  EvaluationQueue,
} from './modules/evaluations/evaluations.queue';
import { createEvaluationsRepository } from './modules/evaluations/evaluations.repository';
import {
  createApplicationEvaluationRouter,
  createSkillScoresRouter,
} from './modules/evaluations/evaluations.routes';
import { createEvaluationsService } from './modules/evaluations/evaluations.service';
import { createReportsController } from './modules/reports/reports.controller';
import { createReportsRepository } from './modules/reports/reports.repository';
import {
  createApplicationReportRouter,
  createDashboardRouter,
  createJobResultsRouter,
} from './modules/reports/reports.routes';
import { createReportsService } from './modules/reports/reports.service';
import { createReviewsController } from './modules/reviews/reviews.controller';
import { createReviewsRepository } from './modules/reviews/reviews.repository';
import {
  createApplicationReviewsRouter,
  REVIEW_BODY_LIMIT,
} from './modules/reviews/reviews.routes';
import { createReviewsService } from './modules/reviews/reviews.service';
import { createTemplatesRepository } from './modules/templates/templates.repository';
import {
  createJobTemplatesRouter,
  createTemplatesRouter,
  TEMPLATE_BODY_LIMIT,
} from './modules/templates/templates.routes';
import { createTemplatesService } from './modules/templates/templates.service';
import { createAuditRecorder } from './modules/audit/audit.recorder';
import { registerAuditedRoutes } from './modules/audit/audit.routes-map';
import { createPrivacyController } from './modules/privacy/privacy.controller';
import { createPrivacyRepository } from './modules/privacy/privacy.repository';
import {
  createAuditLogsRouter,
  createCandidateExportRouter,
  createInsightsRouter,
  createOrgSettingsRouter,
} from './modules/privacy/privacy.routes';
import { createPrivacyService } from './modules/privacy/privacy.service';
import { createFilesController } from './modules/files/files.controller';
import { createFilesRepository } from './modules/files/files.repository';
import { createFilesRouter, createResumeLinkRouter } from './modules/files/files.routes';
import { createFilesService } from './modules/files/files.service';
import {
  builtInScanner,
  combineScanners,
  createClamavScanner,
  setUploadScanner,
} from './lib/file-scan';
import { createFileUrlSigner } from './lib/signed-url';
import { createOrgController } from './modules/org/org.controller';
import { createOrgRepository } from './modules/org/org.repository';
import { createOrgRouter } from './modules/org/org.routes';
import { createOrgService } from './modules/org/org.service';
import { createPingRouter } from './modules/ping/ping.routes';

/** Process-wide dependencies, created once in server.ts and injected (tests pass stubs). */
export interface AppDeps {
  config: AppConfig;
  logger: Logger;
  prisma: PrismaClient;
  redis: Redis;
  mailer: Mailer;
  storage: StorageService;
  /** Claude in production, the fake in tests (F07). Only LlmService uses it. */
  llmProvider: LlmProvider;
  /** Background generation of interview plans (F08-S4): BullMQ in production, in-memory in tests. */
  templateQueue: Pick<TemplateQueue, 'enqueue'>;
  /** Evaluation of completed interviews (F09-S14 queues, F10 runs): BullMQ or in-memory. */
  evaluationQueue: Pick<EvaluationQueue, 'enqueue'>;
}

type ServiceDeps = Pick<
  AppDeps,
  'config' | 'logger' | 'prisma' | 'llmProvider' | 'templateQueue' | 'evaluationQueue'
>;

function buildLlmService({ config, logger, prisma, llmProvider }: ServiceDeps) {
  const usage = createLlmUsageRepository(prisma);
  const llm = createLlmService({
    provider: llmProvider,
    registry: createDefaultPromptRegistry(),
    usage,
    config,
    logger,
  });
  return { llm, usage };
}

function buildTemplatesService(deps: ServiceDeps, llm = buildLlmService(deps).llm) {
  return createTemplatesService({
    repository: createTemplatesRepository(deps.prisma),
    llm,
    queue: deps.templateQueue,
    logger: deps.logger,
  });
}

function buildSessionsService(
  deps: ServiceDeps,
  llm = buildLlmService(deps).llm,
  connections?: SessionConnections,
) {
  return createSessionsService({
    repository: createSessionsRepository(deps.prisma),
    llm,
    logger: deps.logger,
    config: orchestratorConfigFrom(deps.config.sessions),
    connections,
    evaluationQueue: deps.evaluationQueue,
  });
}

function buildEvaluationsService(deps: ServiceDeps, llm = buildLlmService(deps).llm) {
  return createEvaluationsService({
    repository: createEvaluationsRepository(deps.prisma),
    llm,
    queue: deps.evaluationQueue,
    logger: deps.logger,
  });
}

/** F12: audit viewer, retention, export, score distribution. Shares the F06 candidate erase. */
function buildPrivacyService({
  prisma,
  logger,
  storage,
}: Pick<AppDeps, 'prisma' | 'logger' | 'storage'>) {
  const candidates = createCandidatesService({
    repository: createCandidatesRepository(prisma),
    storage,
    logger,
  });
  return createPrivacyService({
    repository: createPrivacyRepository(prisma),
    audit: createAuditRecorder(prisma, logger),
    eraseCandidate: (scope, id) => candidates.erase(scope, id),
    logger,
  });
}

/** Handlers the BullMQ workers run (server.ts starts the workers). */
export function createJobHandlers(deps: ServiceDeps & Pick<AppDeps, 'storage'>) {
  const { llm } = buildLlmService(deps);
  const templates = buildTemplatesService(deps, llm);
  const sessions = buildSessionsService(deps, llm);
  const evaluations = buildEvaluationsService(deps, llm);
  return {
    evaluation: (job: EvaluationJob, attempt: EvaluationAttempt) =>
      evaluations.runEvaluation(job, attempt),
    templateGeneration: (job: TemplateGenerationJob) => templates.runGeneration(job),
    retentionPurge: () => buildPrivacyService(deps).purgeExpired(),
    sessionTimersSweep: async () => {
      const result = await sessions.sweep();
      await sessions.queuePendingEvaluations(); // F09-S14 outbox retry
      return result;
    },
  };
}

/** Builds the Express app without listening — server.ts listens, tests use it via Supertest. */
export function createApp(deps: AppDeps): Express {
  const { config, logger, prisma, redis, mailer, storage } = deps;
  // F12-S7: built-in upload checks, plus ClamAV when configured.
  setUploadScanner(
    config.storage.clamav
      ? combineScanners(builtInScanner, createClamavScanner(config.storage.clamav))
      : builtInScanner,
  );
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(requestLogger(logger));
  app.use(securityHeaders(config));
  // A whole interview plan is sent when it is edited (F08-S6): larger limit for that router only.
  // It runs first, so the global parser below skips bodies it has already read.
  app.use(`${API_V1_PREFIX}/templates`, express.json({ limit: TEMPLATE_BODY_LIMIT }));
  // Candidate answers (F09) may be long and multi-byte.
  app.use(`${API_V1_PREFIX}/session/messages`, express.json({ limit: SESSION_MESSAGE_BODY_LIMIT }));
  // Review notes and decision notes (F11) may be long and multi-byte.
  app.use(`${API_V1_PREFIX}/applications`, express.json({ limit: REVIEW_BODY_LIMIT }));
  app.use(express.json({ limit: config.bodyLimit }));
  app.use(cookieParser());

  // Health is mounted before the rate limiter so probes are never throttled.
  app.use('/health', createHealthRouter(deps));
  app.use(globalRateLimit(config));
  if (config.docsEnabled) app.use('/docs', docsSecurityHeaders, createDocsRouter());

  // Auth (F04): one service + middleware instance shared by every router that needs it.
  const authRepository = createAuthRepository(prisma);
  const authService = createAuthService({
    repository: authRepository,
    config,
    mailer,
    logger,
    audit: createAuditRecorder(prisma, logger),
  });
  const auth = createAuthMiddleware(authService);
  const authController = createAuthController(authService, config);
  const { loginLimits, authLimit, publicLimit } = createAuthRateLimits(config, redis, logger);
  const orgService = createOrgService({
    repository: createOrgRepository(prisma),
    isEmailRegistered: authRepository.emailExists,
    config,
    mailer,
    logger,
  });

  const v1 = express.Router();
  // F12-S4: audit hooks first, so they see every audited route before its module router.
  registerAuditedRoutes(v1, createAuditRecorder(prisma, logger));
  // F12-S10: per-user limits on AI calls and exports, per-session limits on the live interview.
  registerCostlyLimits(v1, { config, redis, logger, auth });
  v1.use(createPingRouter(deps));
  // F12: org data settings (retention) before the org router; audit log viewer; insights.
  const privacyController = createPrivacyController(buildPrivacyService(deps));
  v1.use('/org/settings', createOrgSettingsRouter({ controller: privacyController, auth }));
  v1.use('/audit-logs', createAuditLogsRouter({ controller: privacyController, auth }));
  v1.use('/insights', createInsightsRouter({ controller: privacyController, auth }));
  v1.use('/auth', createAuthRouter({ controller: authController, auth, loginLimits, authLimit }));
  v1.use(
    '/org',
    createOrgRouter({
      controller: createOrgController(orgService),
      authController,
      auth,
      authLimit,
    }),
  );
  // LLM layer (F07): the single gateway to the model for every feature.
  const { llm, usage: llmUsage } = buildLlmService(deps);

  const jobsService = createJobsService({
    repository: createJobsRepository(prisma),
    storage,
    logger,
    llm,
  });
  // Candidates and pipelines (F06). The job-nested router goes before the jobs router so its
  // paths are not swallowed by /jobs/:id.
  const candidatesService = createCandidatesService({
    repository: createCandidatesRepository(prisma),
    storage,
    logger,
  });
  const applicationsController = createApplicationsController(
    createApplicationsService({
      repository: createApplicationsRepository(prisma),
      config,
      mailer,
      logger,
    }),
  );
  v1.use('/jobs/:jobId', createJobApplicationsRouter({ controller: applicationsController, auth }));
  // Dashboard, results and reports (F11): read-only, every signed-in role.
  const reportsController = createReportsController(
    createReportsService({ repository: createReportsRepository(prisma) }),
  );
  v1.use('/dashboard', createDashboardRouter({ controller: reportsController, auth }));
  v1.use('/jobs/:jobId', createJobResultsRouter({ controller: reportsController, auth }));
  // Interview templates (F08).
  const templatesController = createTemplatesController(buildTemplatesService(deps, llm));
  v1.use(
    '/jobs/:jobId/templates',
    createJobTemplatesRouter({ controller: templatesController, auth }),
  );
  v1.use('/templates', createTemplatesRouter({ controller: templatesController, auth }));
  v1.use('/jobs', createJobsRouter({ controller: createJobsController(jobsService), auth }));
  // F12-S6: short-lived signed file links.
  const filesController = createFilesController(
    createFilesService({
      repository: createFilesRepository(prisma),
      storage,
      signer: createFileUrlSigner(config.auth.jwtAccessSecret),
    }),
  );
  v1.use('/files', createFilesRouter({ controller: filesController, limit: publicLimit }));
  v1.use(
    '/candidates/:id/resume/link',
    createResumeLinkRouter({ controller: filesController, auth }),
  );
  v1.use(
    '/candidates/:id/export',
    createCandidateExportRouter({ controller: privacyController, auth }),
  );
  v1.use(
    '/candidates',
    createCandidatesRouter({ controller: createCandidatesController(candidatesService), auth }),
  );
  // Evaluations (F10): before the applications router, which is ADMIN/RECRUITER only, so every
  // signed-in role can read an evaluation.
  const evaluationsController = createEvaluationsController(buildEvaluationsService(deps, llm));
  v1.use(
    '/applications/:id/evaluation',
    createApplicationEvaluationRouter({ controller: evaluationsController, auth }),
  );
  v1.use('/skill-scores', createSkillScoresRouter({ controller: evaluationsController, auth }));
  // Reports, decisions and notes (F11): before the applications router, like evaluations.
  v1.use(
    '/applications/:id',
    createApplicationReportRouter({ controller: reportsController, auth }),
  );
  v1.use(
    '/applications/:id',
    createApplicationReviewsRouter({
      controller: createReviewsController(
        createReviewsService({ repository: createReviewsRepository(prisma), logger }),
      ),
      auth,
    }),
  );
  v1.use('/applications', createApplicationsRouter({ controller: applicationsController, auth }));

  // Candidate-facing routes (F06-S7): invite links and the candidate session.
  const candidateAccess = createCandidateAccessService({
    repository: createCandidateAccessRepository(prisma),
    config,
    logger,
  });
  const candidateAccessController = createCandidateAccessController(candidateAccess, config);
  v1.use(
    '/public',
    createPublicInvitesRouter({ controller: candidateAccessController, publicLimit }),
  );
  v1.use('/session', createCandidateSessionRouter({ controller: candidateAccessController }));
  // Live interview (F09): after the F06 routes, so GET /session keeps its own handling.
  v1.use(
    '/session',
    createInterviewSessionRouter({
      controller: createSessionsController(
        buildSessionsService(
          deps,
          llm,
          createRedisSessionConnections(redis, config.sessions.connectionTtlSeconds * 1000),
        ),
      ),
      requireCandidate: createCandidateAuth(candidateAccess).requireCandidate,
    }),
  );
  v1.use('/llm', createLlmRouter({ auth, usage: llmUsage, config }));
  app.use(API_V1_PREFIX, v1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
