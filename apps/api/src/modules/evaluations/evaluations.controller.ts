import type { OverrideSkillScoreRequest } from '@aiinterviewer/shared';
import type { Request, Response } from 'express';

import { getAuth } from '../../middleware/auth';

import type { EvaluationsService } from './evaluations.service';

type IdParams = { id: string };

/** Thin HTTP adapter; params and bodies are already parsed by `validate(...)`. */
export function createEvaluationsController(service: EvaluationsService) {
  const get = async (req: Request<IdParams>, res: Response) => {
    res.json(await service.getForApplication(getAuth(req).scope, req.params.id));
  };

  const rerun = async (req: Request<IdParams>, res: Response) => {
    const { user, scope } = getAuth(req);
    res.status(202).json(await service.rerun(user, scope, req.params.id));
  };

  const override = async (
    req: Request<IdParams, unknown, OverrideSkillScoreRequest>,
    res: Response,
  ) => {
    const { user, scope } = getAuth(req);
    res.json(await service.override(user, scope, req.params.id, req.body));
  };

  return { get, rerun, override };
}

export type EvaluationsController = ReturnType<typeof createEvaluationsController>;
