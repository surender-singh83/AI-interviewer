import type { OrgDataSettings } from '@aiinterviewer/shared';
import type { Request, Response } from 'express';

import { getAuth } from '../../middleware/auth';

import type { PrivacyService } from './privacy.service';

type IdParams = { id: string };

/** Thin HTTP adapter; queries and bodies are already parsed by `validate(...)`. */
export function createPrivacyController(service: PrivacyService) {
  const listAuditLogs = async (req: Request, res: Response) => {
    const query = req.query as unknown as Parameters<PrivacyService['listAuditLogs']>[1];
    res.json(await service.listAuditLogs(getAuth(req).scope, query));
  };

  const getSettings = async (req: Request, res: Response) => {
    res.json(await service.getSettings(getAuth(req).scope));
  };

  const updateSettings = async (req: Request<object, unknown, OrgDataSettings>, res: Response) => {
    res.json(await service.updateSettings(getAuth(req).scope, req.body));
  };

  const exportCandidate = async (req: Request<IdParams>, res: Response) => {
    const data = await service.exportCandidate(getAuth(req).scope, req.params.id);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `attachment; filename="candidate-${req.params.id}.json"`);
    res.json(data);
  };

  const scoreDistribution = async (req: Request, res: Response) => {
    const query = req.query as unknown as { jobId?: string; months: number };
    res.json(await service.scoreDistribution(getAuth(req).scope, query));
  };

  return { listAuditLogs, getSettings, updateSettings, exportCandidate, scoreDistribution };
}

export type PrivacyController = ReturnType<typeof createPrivacyController>;
