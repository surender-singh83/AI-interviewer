import type { Request, RequestHandler } from 'express';

import { UnauthorizedError } from '../../lib/errors';
import { readCookie } from '../auth/auth.cookies';

import { CANDIDATE_SESSION_COOKIE } from './candidate-access.controller';
import type { CandidateAccessService, CandidateIdentity } from './candidate-access.service';

/**
 * `requireCandidate` resolves the candidate session cookie (F06-S7) and sets `req.candidate`.
 * Used by the live interview routes (F09) under `/api/v1/session`. 401 when there is no cookie or
 * the session has ended (invite revoked or resent, candidate decided on, job no longer open).
 */
export function createCandidateAuth(service: Pick<CandidateAccessService, 'authenticate'>) {
  const requireCandidate: RequestHandler = async (req, _res, next) => {
    const { identity } = await service.authenticate(
      readCookie(req.cookies, CANDIDATE_SESSION_COOKIE),
    );
    req.candidate = identity;
    next();
  };
  return { requireCandidate };
}

/** The candidate behind the request. Only valid on routes behind `requireCandidate`. */
export function getCandidate(req: Pick<Request, 'candidate'>): CandidateIdentity {
  if (!req.candidate) throw new UnauthorizedError();
  return req.candidate;
}
