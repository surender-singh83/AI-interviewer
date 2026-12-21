import type {
  createCandidateRequestSchema,
  listCandidatesQuerySchema,
  updateCandidateRequestSchema,
} from '@aiinterviewer/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';

import { BadRequestError } from '../../lib/errors';
import { sendFile } from '../../lib/send-file';
import { getAuth } from '../../middleware/auth';

import type { CandidatesService } from './candidates.service';

type IdParams = { id: string };

/** Thin HTTP adapter; bodies/queries are already parsed by `validate(...)`. */
export function createCandidatesController(service: CandidatesService) {
  const list = async (req: Request, res: Response) => {
    const query = req.query as unknown as z.output<typeof listCandidatesQuerySchema>;
    res.json(await service.list(getAuth(req).scope, query));
  };

  const get = async (req: Request<IdParams>, res: Response) => {
    res.json(await service.get(getAuth(req).scope, req.params.id));
  };

  const create = async (
    req: Request<object, unknown, z.output<typeof createCandidateRequestSchema>>,
    res: Response,
  ) => {
    res.status(201).json(await service.create(getAuth(req).scope, req.body));
  };

  const update = async (
    req: Request<IdParams, unknown, z.output<typeof updateCandidateRequestSchema>>,
    res: Response,
  ) => {
    res.json(await service.update(getAuth(req).scope, req.params.id, req.body));
  };

  const erase = async (req: Request<IdParams>, res: Response) => {
    await service.erase(getAuth(req).scope, req.params.id);
    res.status(204).end();
  };

  const uploadResume = async (req: Request<IdParams>, res: Response) => {
    const { user, scope } = getAuth(req);
    if (!req.file) throw new BadRequestError('Attach a file.');
    const candidate = await service.uploadResume(user, scope, req.params.id, {
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      size: req.file.size,
    });
    res.json(candidate);
  };

  const downloadResume = async (req: Request<IdParams>, res: Response) => {
    sendFile(res, await service.downloadResume(getAuth(req).scope, req.params.id));
  };

  return { list, get, create, update, erase, uploadResume, downloadResume };
}

export type CandidatesController = ReturnType<typeof createCandidatesController>;
