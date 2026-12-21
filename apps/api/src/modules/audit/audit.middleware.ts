import type { AuditAction, AuditResourceType } from '@aiinterviewer/shared';
import type { Request, RequestHandler, Response } from 'express';

import type { AuditEntry, AuditRecorder } from './audit.recorder';

export interface AuditRule {
  action: AuditAction;
  resourceType: AuditResourceType;
  /** Route param holding the resource id (default `id`). */
  param?: string;
  /** For routes without an id param (e.g. org settings). */
  resourceId?: (req: Request) => string | null;
  /** Small non-PII details from the validated request (e.g. the new status). */
  metadata?: (req: Request, res: Response) => AuditEntry['metadata'];
}

/**
 * Audits a route without touching its handler: the entry is written when the response is about
 * to finish, and only for a successful (< 400) response by a signed-in user. The response is held
 * until the write is done, so an audited action is never reported back before it is recorded.
 * `req.user` is read at that point, so this can sit in front of the router that authenticates.
 */
export function auditRoute(recorder: AuditRecorder, rule: AuditRule): RequestHandler {
  return (req, res, next) => {
    // Later routers replace req.params, so keep this route's params now.
    const params = { ...(req.params as Record<string, string | undefined>) };
    const end = res.end.bind(res) as (...args: unknown[]) => Response;
    let done = false;
    res.end = ((...args: unknown[]) => {
      if (done || res.statusCode >= 400 || !req.user) {
        done = true;
        return end(...args);
      }
      done = true;
      void recorder
        .record({
          orgId: req.user.orgId,
          actorType: 'USER',
          actorId: req.user.id,
          action: rule.action,
          resourceType: rule.resourceType,
          resourceId: rule.resourceId ? rule.resourceId(req) : (params[rule.param ?? 'id'] ?? null),
          metadata: safeMetadata(rule, req, res),
          ip: req.ip ?? null,
        })
        .finally(() => end(...args));
      return res;
    }) as Response['end'];
    next();
  };
}

function safeMetadata(rule: AuditRule, req: Request, res: Response): AuditEntry['metadata'] {
  try {
    return rule.metadata?.(req, res) ?? {};
  } catch {
    return {};
  }
}
