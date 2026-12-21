import type { CreateReviewNoteRequest } from '@aiinterviewer/shared';
import type { Request, Response } from 'express';

import { getAuth } from '../../middleware/auth';

import type { ReviewsService } from './reviews.service';

type IdParams = { id: string };

/** Thin HTTP adapter; params and bodies are already parsed by `validate(...)`. */
export function createReviewsController(service: ReviewsService) {
  const recordDecision = async (req: Request<IdParams>, res: Response) => {
    const { user, scope } = getAuth(req);
    const body = req.body as Parameters<ReviewsService['recordDecision']>[3];
    res.status(201).json(await service.recordDecision(user, scope, req.params.id, body));
  };

  const listNotes = async (req: Request<IdParams>, res: Response) => {
    res.json(await service.listNotes(getAuth(req).scope, req.params.id));
  };

  const addNote = async (
    req: Request<IdParams, unknown, CreateReviewNoteRequest>,
    res: Response,
  ) => {
    const { user, scope } = getAuth(req);
    res.status(201).json(await service.addNote(user, scope, req.params.id, req.body.body));
  };

  return { recordDecision, listNotes, addNote };
}

export type ReviewsController = ReturnType<typeof createReviewsController>;
