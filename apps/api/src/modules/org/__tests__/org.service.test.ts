import { describe, expect, it, vi } from 'vitest';

import { createMemoryMailer } from '../../../lib/mailer';
import { tenantScope } from '../../../lib/tenant';
import { silentLogger } from '../../../test/helpers';
import type { OrgRepository } from '../org.repository';
import { createOrgService, INVITE_TTL_DAYS } from '../org.service';

const NOW = new Date('2026-03-01T12:00:00.000Z');
const scope = tenantScope('0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d');
const actor = { id: 'admin-1', orgId: scope.orgId, role: 'ADMIN' as const };

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'user-2',
  email: 'sam@example.com',
  name: 'Sam',
  role: 'RECRUITER' as const,
  status: 'ACTIVE' as const,
  lastLoginAt: null,
  createdAt: NOW,
  ...overrides,
});

function setup(repo: Partial<Record<keyof OrgRepository, unknown>>, registered = false) {
  const mailer = createMemoryMailer();
  const service = createOrgService({
    repository: repo as unknown as OrgRepository,
    isEmailRegistered: vi.fn().mockResolvedValue(registered),
    config: { webAppUrl: 'https://app.example.com' },
    mailer,
    logger: silentLogger,
    now: () => NOW,
  });
  return { service, mailer };
}

describe('orgService.listUsers', () => {
  it('translates page/pageSize into skip/take and returns list meta', async () => {
    const listUsers = vi.fn().mockResolvedValue({ items: [row()], total: 41 });
    const { service } = setup({ listUsers });

    const result = await service.listUsers(scope, { page: 3, pageSize: 20 });

    expect(listUsers).toHaveBeenCalledWith(scope, { skip: 40, take: 20 });
    expect(result.meta).toEqual({ page: 3, pageSize: 20, total: 41 });
    expect(result.data[0]).toMatchObject({ id: 'user-2', createdAt: NOW.toISOString() });
  });
});

describe('orgService.updateUser', () => {
  it('refuses to let an admin change themselves', async () => {
    const updateUser = vi.fn();
    const { service } = setup({ updateUser });

    await expect(
      service.updateUser(actor, scope, actor.id, { role: 'VIEWER' }),
    ).rejects.toMatchObject({ status: 403 });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('reports users outside the tenant as not found', async () => {
    const { service } = setup({ updateUser: vi.fn().mockResolvedValue(null) });
    await expect(
      service.updateUser(actor, scope, 'other', { role: 'VIEWER' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('revokes sessions only when deactivating', async () => {
    const revokeUserSessions = vi.fn().mockResolvedValue({});
    const { service } = setup({
      updateUser: vi.fn().mockResolvedValue(row({ status: 'DEACTIVATED' })),
      revokeUserSessions,
    });

    await service.updateUser(actor, scope, 'user-2', { role: 'VIEWER' });
    expect(revokeUserSessions).not.toHaveBeenCalled();

    await service.updateUser(actor, scope, 'user-2', { status: 'DEACTIVATED' });
    expect(revokeUserSessions).toHaveBeenCalledWith(scope, 'user-2', NOW);
  });
});

describe('orgService.createInvite', () => {
  const repo = () => ({
    findOrg: vi.fn().mockResolvedValue({ id: scope.orgId, name: 'Acme' }),
    findUser: vi.fn().mockResolvedValue(row({ id: actor.id, name: 'Ada Admin' })),
    createInvite: vi.fn().mockImplementation(async (_s, data) => ({
      id: 'inv-1',
      ...data,
      createdAt: NOW,
      invitedBy: { name: 'Ada Admin' },
    })),
  });

  it('stores a hashed token for 7 days and emails a link to the web app', async () => {
    const r = repo();
    const { service, mailer } = setup(r);

    const invite = await service.createInvite(actor, scope, {
      email: 'new@example.com',
      role: 'VIEWER',
    });

    const [, data] = r.createInvite.mock.calls[0]!;
    expect(data.expiresAt).toEqual(new Date(NOW.getTime() + INVITE_TTL_DAYS * 86_400_000));
    expect(data.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(mailer.sent[0]!.text).toContain('https://app.example.com/accept-invite?token=');
    expect(mailer.sent[0]!.text).not.toContain(data.tokenHash);
    expect(invite).toMatchObject({ email: 'new@example.com', invitedBy: 'Ada Admin' });
  });

  it('rejects emails that already have an account', async () => {
    const r = repo();
    const { service } = setup(r, true);

    await expect(
      service.createInvite(actor, scope, { email: 'taken@example.com', role: 'VIEWER' }),
    ).rejects.toMatchObject({ status: 409 });
    expect(r.createInvite).not.toHaveBeenCalled();
  });

  it('reports a mail failure as 503 so the admin can retry', async () => {
    const service = createOrgService({
      repository: repo() as unknown as OrgRepository,
      isEmailRegistered: vi.fn().mockResolvedValue(false),
      config: { webAppUrl: 'https://app.example.com' },
      mailer: { send: vi.fn().mockRejectedValue(new Error('SMTP down')), close: vi.fn() },
      logger: silentLogger,
      now: () => NOW,
    });

    await expect(
      service.createInvite(actor, scope, { email: 'new@example.com', role: 'VIEWER' }),
    ).rejects.toMatchObject({ status: 503 });
  });
});

describe('orgService.revokeInvite', () => {
  it('404s when nothing was revoked', async () => {
    const { service } = setup({ revokeInvite: vi.fn().mockResolvedValue(false) });
    await expect(service.revokeInvite(scope, 'inv-x')).rejects.toMatchObject({ status: 404 });
  });
});
