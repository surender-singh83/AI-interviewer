import type {
  CreateInviteRequest,
  PaginationQuery,
  UpdateOrgUserRequest,
} from '@aiinterviewer/shared';
import type { Request, Response } from 'express';

import { getAuth } from '../../middleware/auth';

import type { OrgService } from './org.service';

type IdParams = { id: string };

/** Thin HTTP adapter; every call passes the caller's tenant scope from `getAuth`. */
export function createOrgController(service: OrgService) {
  const listUsers = async (req: Request, res: Response) => {
    const { scope } = getAuth(req);
    res.json(await service.listUsers(scope, req.query as unknown as PaginationQuery));
  };

  const updateUser = async (
    req: Request<IdParams, unknown, UpdateOrgUserRequest>,
    res: Response,
  ) => {
    const { user, scope } = getAuth(req);
    res.json(await service.updateUser(user, scope, req.params.id, req.body));
  };

  const listInvites = async (req: Request, res: Response) => {
    res.json({ data: await service.listInvites(getAuth(req).scope) });
  };

  const createInvite = async (
    req: Request<object, unknown, CreateInviteRequest>,
    res: Response,
  ) => {
    const { user, scope } = getAuth(req);
    res.status(201).json(await service.createInvite(user, scope, req.body));
  };

  const revokeInvite = async (req: Request<IdParams>, res: Response) => {
    await service.revokeInvite(getAuth(req).scope, req.params.id);
    res.status(204).end();
  };

  return { listUsers, updateUser, listInvites, createInvite, revokeInvite };
}

export type OrgController = ReturnType<typeof createOrgController>;
