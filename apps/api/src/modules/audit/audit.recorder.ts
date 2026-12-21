import type { AuditAction, AuditActorType, AuditResourceType } from '@aiinterviewer/shared';

import type { Prisma } from '../../generated/prisma/client';
import type { Logger } from '../../lib/logger';
import type { PrismaClient } from '../../lib/prisma';

// F12-S4 — writes the append-only audit trail. Entries hold ids and small non-PII details only.

export interface AuditEntry {
  orgId: string;
  actorType: AuditActorType;
  actorId: string | null;
  action: AuditAction;
  resourceType: AuditResourceType;
  resourceId: string | null;
  metadata?: Record<string, string | number | boolean | null>;
  ip?: string | null;
}

export interface AuditRecorder {
  /** Never throws: a failed write is logged (ids only) and the action goes on. */
  record(entry: AuditEntry): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createAuditRecorder(prisma: PrismaClient, logger: Logger): AuditRecorder {
  return {
    async record(entry) {
      try {
        await prisma.auditLog.create({
          data: {
            orgId: entry.orgId,
            actorType: entry.actorType,
            actorId: entry.actorId,
            action: entry.action,
            resourceType: entry.resourceType,
            // A malformed id (rejected request) is not stored as a resource.
            resourceId: entry.resourceId && UUID.test(entry.resourceId) ? entry.resourceId : null,
            metadata: (entry.metadata ?? {}) as Prisma.InputJsonValue,
            ip: entry.ip ?? null,
          },
        });
      } catch (err) {
        logger.error(
          {
            action: entry.action,
            resourceType: entry.resourceType,
            resourceId: entry.resourceId,
            reason: err instanceof Error ? err.name : 'unknown',
          },
          'Audit log write failed',
        );
      }
    },
  };
}
