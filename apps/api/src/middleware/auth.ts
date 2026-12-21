import type { UserRole } from '@aiinterviewer/shared';
import type { Request, RequestHandler } from 'express';

import { ForbiddenError, UnauthorizedError } from '../lib/errors';
import { tenantScope, type TenantScope } from '../lib/tenant';
import { ACCESS_COOKIE, readCookie } from '../modules/auth/auth.cookies';
import type { AuthenticatedUser, AuthService } from '../modules/auth/auth.service';

export type { AuthenticatedUser };

/**
 * `requireAuth` reads the access-token cookie, resolves it to an active user and sets
 * `req.user` + `req.orgId`. `requireRole(...)` must come after it. Both report through the
 * standard error envelope (401 / 403).
 */
export function createAuthMiddleware(authService: Pick<AuthService, 'authenticate'>) {
  const requireAuth: RequestHandler = async (req, _res, next) => {
    const user = await authService.authenticate(readCookie(req.cookies, ACCESS_COOKIE));
    req.user = user;
    req.orgId = user.orgId;
    next();
  };

  function requireRole(...roles: [UserRole, ...UserRole[]]): RequestHandler {
    const allowed = new Set<UserRole>(roles);
    return (req, _res, next) => {
      if (!req.user) throw new UnauthorizedError();
      if (!allowed.has(req.user.role)) throw new ForbiddenError();
      next();
    };
  }

  return { requireAuth, requireRole };
}

export type AuthMiddleware = ReturnType<typeof createAuthMiddleware>;

/** The authenticated caller and their tenant scope. Only valid on routes behind `requireAuth`. */
export function getAuth(req: Pick<Request, 'user' | 'orgId'>): {
  user: AuthenticatedUser;
  scope: TenantScope;
} {
  if (!req.user || !req.orgId) throw new UnauthorizedError();
  return { user: req.user, scope: tenantScope(req.orgId) };
}
