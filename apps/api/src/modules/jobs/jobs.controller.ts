import type {
  ChangeJobStatusRequest,
  createJobRequestSchema,
  listJobsQuerySchema,
  replaceJobSkillsRequestSchema,
  updateJobRequestSchema,
} from '@aiinterviewer/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';

import { sendFile } from '../../lib/send-file';
import { BadRequestError } from '../../lib/errors';
import { getAuth } from '../../middleware/auth';

import type { JobsService } from './jobs.service';

type IdParams = { id: string };

/** Thin HTTP adapter; bodies/queries are already parsed by `validate(...)`. */
export function createJobsController(service: JobsService) {
  const list = async (req: Request, res: Response) => {
    const query = req.query as unknown as z.output<typeof listJobsQuerySchema>;
    res.json(await service.list(getAuth(req).scope, query));
  };

  const get = async (req: Request<IdParams>, res: Response) => {
    res.json(await service.get(getAuth(req).scope, req.params.id));
  };

  const create = async (
    req: Request<object, unknown, z.output<typeof createJobRequestSchema>>,
    res: Response,
  ) => {
    const { user, scope } = getAuth(req);
    res.status(201).json(await service.create(user, scope, req.body));
  };

  const update = async (
    req: Request<IdParams, unknown, z.output<typeof updateJobRequestSchema>>,
    res: Response,
  ) => {
    res.json(await service.update(getAuth(req).scope, req.params.id, req.body));
  };

  const changeStatus = async (
    req: Request<IdParams, unknown, ChangeJobStatusRequest>,
    res: Response,
  ) => {
    res.json(await service.changeStatus(getAuth(req).scope, req.params.id, req.body.status));
  };

  const replaceSkills = async (
    req: Request<IdParams, unknown, z.output<typeof replaceJobSkillsRequestSchema>>,
    res: Response,
  ) => {
    res.json(await service.replaceSkills(getAuth(req).scope, req.params.id, req.body.skills));
  };

  const uploadJobDescription = async (req: Request<IdParams>, res: Response) => {
    const { user, scope } = getAuth(req);
    if (!req.file) throw new BadRequestError('Attach a file.');
    const job = await service.uploadJobDescription(user, scope, req.params.id, {
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      size: req.file.size,
    });
    res.json(job);
  };

  const suggestSkills = async (req: Request<IdParams>, res: Response) => {
    res.json(await service.suggestSkills(getAuth(req).scope, req.params.id));
  };

  const downloadJobDescription = async (req: Request<IdParams>, res: Response) => {
    const file = await service.downloadJobDescription(getAuth(req).scope, req.params.id);
    sendFile(res, file);
  };

  return {
    list,
    get,
    create,
    update,
    changeStatus,
    replaceSkills,
    uploadJobDescription,
    downloadJobDescription,
    suggestSkills,
  };
}

export type JobsController = ReturnType<typeof createJobsController>;
