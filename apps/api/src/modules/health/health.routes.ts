import { Router } from 'express';

import type { AppDeps } from '../../app';

import { createHealthController } from './health.controller';
import { createHealthRepository } from './health.repository';
import { createHealthService } from './health.service';

/** Mounted at /health (outside /api/v1, no auth, not rate limited). */
export function createHealthRouter({ prisma, redis, logger }: AppDeps): Router {
  const controller = createHealthController(
    createHealthService(createHealthRepository(prisma, redis), logger),
  );

  const router = Router();
  router.get('/live', controller.live);
  router.get('/ready', controller.ready);
  return router;
}
