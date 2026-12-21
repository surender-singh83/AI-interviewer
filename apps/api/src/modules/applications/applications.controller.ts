import type {
  ChangeApplicationStatusRequest,
  createApplicationRequestSchema,
  importCandidatesQuerySchema,
  listApplicationsQuerySchema,
} from '@aiinterviewer/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';

import { BadRequestError } from '../../lib/errors';
import { getAuth } from '../../middleware/auth';

import type { ApplicationsService } from './applications.service';

type IdParams = { id: string };
type JobParams = { jobId: string };

/** Thin HTTP adapter; bodies/queries are already parsed by `validate(...)`. */
export function createApplicationsController(service: ApplicationsService) {
  const list = async (req: Request<JobParams>, res: Response) => {
    const query = req.query as unknown as z.output<typeof listApplicationsQuerySchema>;
    res.json(await service.list(getAuth(req).scope, req.params.jobId, query));
  };

  const create = async (
    req: Request<JobParams, unknown, z.output<typeof createApplicationRequestSchema>>,
    res: Response,
  ) => {
    res.status(201).json(await service.create(getAuth(req).scope, req.params.jobId, req.body));
  };

  const importCsv = async (req: Request<JobParams>, res: Response) => {
    if (!req.file) throw new BadRequestError('Attach a CSV file.');
    const { dryRun } = req.query as unknown as z.output<typeof importCandidatesQuerySchema>;
    res.json(
      await service.importCsv(
        getAuth(req).scope,
        req.params.jobId,
        { buffer: req.file.buffer },
        dryRun,
      ),
    );
  };

  const changeStatus = async (
    req: Request<IdParams, unknown, ChangeApplicationStatusRequest>,
    res: Response,
  ) => {
    res.json(await service.changeStatus(getAuth(req).scope, req.params.id, req.body.status));
  };

  const sendInvite = async (req: Request<IdParams>, res: Response) => {
    const { user, scope } = getAuth(req);
    res.json(await service.sendInvite(user, scope, req.params.id));
  };

  const revokeInvite = async (req: Request<IdParams>, res: Response) => {
    res.json(await service.revokeInvite(getAuth(req).scope, req.params.id));
  };

  return { list, create, importCsv, changeStatus, sendInvite, revokeInvite };
}

export type ApplicationsController = ReturnType<typeof createApplicationsController>;
