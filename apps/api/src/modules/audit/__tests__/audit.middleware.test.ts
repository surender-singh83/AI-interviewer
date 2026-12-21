import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createMiddlewareTestApp, silentLogger, stubPrisma } from '../../../test/helpers';
import { auditRoute } from '../audit.middleware';
import { createAuditRecorder, type AuditRecorder } from '../audit.recorder';

const user = {
  id: '0b6f1f0e-1d7c-4a37-9a8a-1c9f3f3b2d11',
  orgId: '1c9f3f3b-2d11-4a37-9a8a-0b6f1f0e1d7c',
  role: 'ADMIN',
};
const ID = '2d111c9f-3f3b-4a37-9a8a-0b6f1f0e1d7c';

function app(recorder: AuditRecorder, status = 200, signedIn = true) {
  return createMiddlewareTestApp((a) => {
    a.get(
      '/things/:id',
      auditRoute(recorder, {
        action: 'REPORT_VIEWED',
        resourceType: 'APPLICATION',
        metadata: () => ({ k: 'v' }),
      }),
    );
    a.get('/things/:id', (req, res) => {
      if (signedIn) Object.assign(req, { user });
      res.status(status).json({ ok: true });
    });
  });
}

describe('auditRoute', () => {
  it('records a successful request after the handler, with the route id, before replying', async () => {
    const order: string[] = [];
    const recorder: AuditRecorder = {
      record: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 20));
        order.push('recorded');
      }),
    };
    await request(app(recorder)).get(`/things/${ID}`).expect(200);
    order.push('replied');
    expect(order).toEqual(['recorded', 'replied']);
    expect(recorder.record).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: user.orgId,
        actorType: 'USER',
        actorId: user.id,
        resourceId: ID,
        metadata: { k: 'v' },
      }),
    );
  });

  it('skips failed and anonymous requests', async () => {
    const recorder: AuditRecorder = { record: vi.fn() };
    await request(app(recorder, 404)).get(`/things/${ID}`).expect(404);
    await request(app(recorder, 200, false))
      .get(`/things/${ID}`)
      .expect(200);
    expect(recorder.record).not.toHaveBeenCalled();
  });
});

describe('createAuditRecorder', () => {
  it('never throws: a failed write is logged with ids only', async () => {
    const error = vi.fn();
    const prisma = stubPrisma({
      auditLog: { create: vi.fn().mockRejectedValue(new Error('db down for jane@example.com')) },
    });
    const recorder = createAuditRecorder(prisma, { ...silentLogger, error } as never);
    await expect(
      recorder.record({
        orgId: user.orgId,
        actorType: 'USER',
        actorId: user.id,
        action: 'NOTE_ADDED',
        resourceType: 'APPLICATION',
        resourceId: ID,
      }),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'NOTE_ADDED', resourceId: ID, reason: 'Error' }),
      'Audit log write failed',
    );
  });

  it('drops a resource id that is not a UUID', async () => {
    const create = vi.fn().mockResolvedValue({});
    const recorder = createAuditRecorder(stubPrisma({ auditLog: { create } }), silentLogger);
    await recorder.record({
      orgId: user.orgId,
      actorType: 'SYSTEM',
      actorId: null,
      action: 'CANDIDATE_PURGED',
      resourceType: 'CANDIDATE',
      resourceId: 'nope',
    });
    expect(create.mock.calls[0]![0].data.resourceId).toBeNull();
  });
});
