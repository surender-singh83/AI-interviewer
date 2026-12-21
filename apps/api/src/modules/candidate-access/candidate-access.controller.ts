import { API_V1_PREFIX, type ConsentRequest } from '@aiinterviewer/shared';
import type { Request, Response } from 'express';

import type { AppConfig } from '../../config';
import { readCookie } from '../auth/auth.cookies';

import type { CandidateAccessService } from './candidate-access.service';

/** httpOnly candidate session (F06-S7), sent only to the candidate session routes. */
export const CANDIDATE_SESSION_COOKIE = 'aii_candidate';
export const CANDIDATE_SESSION_COOKIE_PATH = `${API_V1_PREFIX}/session`;

type TokenParams = { token: string };

export function createCandidateAccessController(
  service: CandidateAccessService,
  config: Pick<AppConfig, 'auth'>,
) {
  const viewInvite = async (req: Request<TokenParams>, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await service.viewInvite(req.params.token));
  };

  const consent = async (req: Request<TokenParams, unknown, ConsentRequest>, res: Response) => {
    const { sessionToken, session } = await service.consent(req.params.token, req.body, {
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.cookie(CANDIDATE_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      secure: config.auth.cookieSecure,
      sameSite: 'lax',
      path: CANDIDATE_SESSION_COOKIE_PATH,
      maxAge: service.sessionTtlSeconds * 1000,
      ...(config.auth.cookieDomain ? { domain: config.auth.cookieDomain } : {}),
    });
    res.status(201).json(session);
  };

  const getSession = async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await service.getSession(readCookie(req.cookies, CANDIDATE_SESSION_COOKIE)));
  };

  return { viewInvite, consent, getSession };
}

export type CandidateAccessController = ReturnType<typeof createCandidateAccessController>;
