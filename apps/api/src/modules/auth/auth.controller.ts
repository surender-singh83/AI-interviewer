import type {
  AcceptInviteRequest,
  ForgotPasswordRequest,
  LoginRequest,
  ResetPasswordRequest,
  SignupRequest,
} from '@aiinterviewer/shared';
import type { Request, RequestHandler, Response } from 'express';

import type { AppConfig } from '../../config';
import { getAuth } from '../../middleware/auth';

import { clearSessionCookies, readCookie, REFRESH_COOKIE, setSessionCookies } from './auth.cookies';
import type { AuthService, IssuedSession, RequestMeta } from './auth.service';

function meta(req: Pick<Request, 'ip' | 'get'>): RequestMeta {
  return { ip: req.ip, userAgent: req.get('user-agent') };
}

/** HTTP adapter: cookies in/out, validated bodies to the service. No business logic. */
export function createAuthController(service: AuthService, config: Pick<AppConfig, 'auth'>) {
  function sendSession(res: Response, status: number, issued: IssuedSession): void {
    setSessionCookies(res, config.auth, issued);
    res.status(status).json(issued.session);
  }

  const signup = async (req: Request<object, unknown, SignupRequest>, res: Response) => {
    sendSession(res, 201, await service.signup(req.body, meta(req)));
  };

  const login = async (req: Request<object, unknown, LoginRequest>, res: Response) => {
    sendSession(res, 200, await service.login(req.body, meta(req)));
  };

  // On failure the cookies are left alone: a concurrent refresh in another tab may just have set
  // fresh ones, and clearing them here would sign that tab out too.
  const refresh: RequestHandler = async (req, res) => {
    const issued = await service.refresh(readCookie(req.cookies, REFRESH_COOKIE), meta(req));
    setSessionCookies(res, config.auth, issued);
    res.status(204).end();
  };

  const logout: RequestHandler = async (req, res) => {
    await service.logout(readCookie(req.cookies, REFRESH_COOKIE), meta(req));
    clearSessionCookies(res, config.auth);
    res.status(204).end();
  };

  const me: RequestHandler = async (req, res) => {
    res.json(await service.me(getAuth(req).user.id));
  };

  const forgotPassword = async (
    req: Request<object, unknown, ForgotPasswordRequest>,
    res: Response,
  ) => {
    await service.forgotPassword(req.body);
    res.status(204).end();
  };

  const resetPassword = async (
    req: Request<object, unknown, ResetPasswordRequest>,
    res: Response,
  ) => {
    await service.resetPassword(req.body);
    res.status(204).end();
  };

  const acceptInvite = async (
    req: Request<object, unknown, AcceptInviteRequest>,
    res: Response,
  ) => {
    sendSession(res, 201, await service.acceptInvite(req.body, meta(req)));
  };

  return { signup, login, refresh, logout, me, forgotPassword, resetPassword, acceptInvite };
}

export type AuthController = ReturnType<typeof createAuthController>;
