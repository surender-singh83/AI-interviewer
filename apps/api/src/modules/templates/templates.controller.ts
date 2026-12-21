import { API_V1_PREFIX } from '@aiinterviewer/shared';
import type {
  ApproveTemplateRequest,
  RegenerateQuestionRequest,
  UpdateTemplateRequest,
} from '@aiinterviewer/shared';
import type { Request, Response } from 'express';

import { getAuth } from '../../middleware/auth';

import type { TemplatesService } from './templates.service';

type IdParams = { id: string };
type JobParams = { jobId: string };
type QuestionParams = { id: string; questionId: string };

/** Thin HTTP adapter; params and bodies are already parsed by `validate(...)`. */
export function createTemplatesController(service: TemplatesService) {
  const generate = async (req: Request<JobParams>, res: Response) => {
    const { user, scope } = getAuth(req);
    const status = await service.startGeneration(scope, req.params.jobId, user.id);
    res.status(202).location(`${API_V1_PREFIX}/templates/${status.id}/status`).json(status);
  };

  const list = async (req: Request<JobParams>, res: Response) => {
    res.json({ data: await service.listForJob(getAuth(req).scope, req.params.jobId) });
  };

  const status = async (req: Request<IdParams>, res: Response) => {
    res.json(await service.getStatus(getAuth(req).scope, req.params.id));
  };

  const get = async (req: Request<IdParams>, res: Response) => {
    res.json(await service.get(getAuth(req).scope, req.params.id));
  };

  const update = async (req: Request<IdParams, unknown, UpdateTemplateRequest>, res: Response) => {
    res.json(await service.update(getAuth(req).scope, req.params.id, req.body));
  };

  const regenerateQuestion = async (
    req: Request<QuestionParams, unknown, RegenerateQuestionRequest>,
    res: Response,
  ) => {
    const { id, questionId } = req.params;
    res.json(await service.regenerateQuestion(getAuth(req).scope, id, questionId, req.body));
  };

  const approve = async (
    req: Request<IdParams, unknown, ApproveTemplateRequest>,
    res: Response,
  ) => {
    const { user, scope } = getAuth(req);
    res.json(await service.approve(scope, req.params.id, user.id, req.body));
  };

  const createDraft = async (req: Request<IdParams>, res: Response) => {
    const { user, scope } = getAuth(req);
    const template = await service.createDraftFrom(scope, req.params.id, user.id);
    res.status(201).location(`${API_V1_PREFIX}/templates/${template.id}`).json(template);
  };

  return { generate, list, status, get, update, regenerateQuestion, approve, createDraft };
}

export type TemplatesController = ReturnType<typeof createTemplatesController>;
