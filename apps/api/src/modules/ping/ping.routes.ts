import { Router } from 'express';

import type { AppDeps } from '../../app';
import { validate } from '../../middleware/validate';

import { createPingController } from './ping.controller';
import { createPingRepository } from './ping.repository';
import { pingEchoRequestSchema } from './ping.schemas';
import { createPingService } from './ping.service';

/**
 * Reference module (F02-S10) — copy this layout for new modules:
 *   <name>.routes.ts      wiring: repository → service → controller, validation, auth (F04)
 *   <name>.controller.ts  HTTP in/out only
 *   <name>.service.ts     business logic, throws AppError subclasses
 *   <name>.repository.ts  Prisma only, tenant-scoped by orgId
 *   <name>.schemas.ts     re-exports contracts from packages/shared
 *   <name>.openapi.ts     OpenAPI path registrations (F02-S11)
 *   __tests__/            service unit tests + Supertest integration tests
 * Mounted under /api/v1.
 */
export function createPingRouter({ prisma }: AppDeps): Router {
  const controller = createPingController(createPingService(createPingRepository(prisma)));

  const router = Router();
  router.get('/ping', controller.ping);
  router.post('/ping/echo', validate({ body: pingEchoRequestSchema }), controller.echo);
  return router;
}
