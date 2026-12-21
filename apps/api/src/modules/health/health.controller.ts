import type { RequestHandler } from 'express';

import type { HealthService } from './health.service';

export function createHealthController(service: HealthService) {
  const live: RequestHandler = (_req, res) => {
    res.json(service.live());
  };

  // Readiness reports per-dependency status, so it returns its own body with 503 rather than the
  // standard error envelope — load balancers and dashboards read `checks`.
  const ready: RequestHandler = async (_req, res) => {
    const result = await service.ready();
    res.status(result.status === 'ok' ? 200 : 503).json(result);
  };

  return { live, ready };
}
