import type { LlmUsageQuery, LlmUsageResponse } from '@aiinterviewer/shared';
import { llmUsageQuerySchema } from '@aiinterviewer/shared';
import { Router, type Request, type Response } from 'express';

import type { AppConfig } from '../../config';
import { getAuth, type AuthMiddleware } from '../../middleware/auth';
import { validate } from '../../middleware/validate';

import { monthStart } from './llm.service';
import type { LlmUsageReportRepository } from './usage.repository';

/** The month [from, to) for `YYYY-MM`, or the current month (UTC). */
function monthRange(month: string | undefined, now: Date): { from: Date; to: Date; label: string } {
  const from = month ? new Date(`${month}-01T00:00:00Z`) : monthStart(now);
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  return { from, to, label: from.toISOString().slice(0, 7) };
}

/** Mounted at `/api/v1/llm`: AI usage report for org admins (F07-S7/S10). */
export function createLlmRouter(deps: {
  auth: AuthMiddleware;
  usage: LlmUsageReportRepository;
  config: Pick<AppConfig, 'llm'>;
  now?: () => Date;
}): Router {
  const { auth, usage, config, now = () => new Date() } = deps;
  const router = Router();

  router.get(
    '/usage',
    auth.requireAuth,
    auth.requireRole('ADMIN'),
    validate({ query: llmUsageQuerySchema }),
    async (req: Request, res: Response) => {
      const { scope } = getAuth(req);
      const { month } = req.query as unknown as LlmUsageQuery;
      const { from, to, label } = monthRange(month, now());
      const rows = await usage.summary(scope, from, to);
      const used = rows.reduce((n, r) => n + r.inputTokens + r.outputTokens, 0);
      const limit = config.llm.orgMonthlyTokenBudget || null;
      const body: LlmUsageResponse = {
        month: label,
        budget: {
          limit,
          used,
          warning: limit !== null && used >= limit * config.llm.budgetWarnRatio,
          exceeded: limit !== null && used >= limit,
        },
        rows,
      };
      res.json(body);
    },
  );

  return router;
}
