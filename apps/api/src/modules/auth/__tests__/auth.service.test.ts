import { describe, expect, it, vi } from 'vitest';

import { signAccessToken } from '../../../lib/jwt';
import { createMemoryMailer } from '../../../lib/mailer';
import { hashPassword } from '../../../lib/password';
import { hashToken } from '../../../lib/tokens';
import { silentLogger, testConfig } from '../../../test/helpers';
import type { AuthRepository } from '../auth.repository';
import { createAuthService, ROTATION_GRACE_MS } from '../auth.service';

const NOW = new Date('2026-03-01T12:00:00.000Z');
const config = testConfig();
const ORG = { id: '0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d', name: 'Acme' };

const passwordHash = hashPassword('correct-password');

async function user(overrides: Record<string, unknown> = {}) {
  return {
    id: '6f1c1a52-8f0e-4c8e-9d0c-1f7d6a2b3c4d',
    orgId: ORG.id,
    email: 'jane.doe@example.com',
    name: 'Jane Doe',
    role: 'RECRUITER' as const,
    status: 'ACTIVE' as const,
    lastLoginAt: null,
    passwordHash: await passwordHash,
    createdAt: NOW,
    updatedAt: NOW,
    org: ORG,
    ...overrides,
  };
}

function setup(repo: Partial<Record<keyof AuthRepository, unknown>>) {
  const mailer = createMemoryMailer();
  const service = createAuthService({
    repository: {
      createRefreshToken: vi.fn().mockResolvedValue({}),
      touchLastLogin: vi.fn().mockResolvedValue({}),
      ...repo,
    } as unknown as AuthRepository,
    config,
    mailer,
    logger: silentLogger,
    now: () => NOW,
  });
  return { service, mailer };
}

function tokenRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rt-1',
    userId: '6f1c1a52-8f0e-4c8e-9d0c-1f7d6a2b3c4d',
    familyId: 'fam-1',
    tokenHash: hashToken('raw'),
    expiresAt: new Date(NOW.getTime() + 60_000),
    revokedAt: null as Date | null,
    ...overrides,
  };
}

describe('authService.login', () => {
  it('signs in an active user with the right password', async () => {
    const touchLastLogin = vi.fn().mockResolvedValue({});
    const { service } = setup({
      findUserByEmail: vi.fn().mockResolvedValue(await user()),
      touchLastLogin,
    });

    const issued = await service.login(
      { email: 'jane.doe@example.com', password: 'correct-password' },
      {},
    );

    expect(issued.session.user.lastLoginAt).toBe(NOW.toISOString());
    expect(touchLastLogin).toHaveBeenCalledWith(expect.any(String), NOW);
    expect(issued.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('rejects unknown users with the same error as a wrong password', async () => {
    const { service } = setup({ findUserByEmail: vi.fn().mockResolvedValue(null) });
    await expect(
      service.login({ email: 'x@example.com', password: 'whatever' }, {}),
    ).rejects.toMatchObject({ status: 401, message: 'Invalid email or password' });
  });

  it('rejects deactivated users even with the right password', async () => {
    const { service } = setup({
      findUserByEmail: vi.fn().mockResolvedValue(await user({ status: 'DEACTIVATED' })),
    });
    await expect(
      service.login({ email: 'jane.doe@example.com', password: 'correct-password' }, {}),
    ).rejects.toMatchObject({ status: 401, message: 'Invalid email or password' });
  });
});

describe('authService.refresh', () => {
  it('rotates a live token within the same family', async () => {
    const rotateRefreshToken = vi.fn().mockResolvedValue({});
    const { service } = setup({
      findRefreshToken: vi.fn().mockResolvedValue({ ...tokenRecord(), user: await user() }),
      rotateRefreshToken,
    });

    const issued = await service.refresh('raw', { userAgent: 'x'.repeat(400) });

    const [oldId, next, at] = rotateRefreshToken.mock.calls[0]!;
    expect(oldId).toBe('rt-1');
    expect(next).toMatchObject({ familyId: 'fam-1', tokenHash: hashToken(issued.refreshToken) });
    expect(next.userAgent).toHaveLength(255);
    expect(at).toBe(NOW);
  });

  it('revokes the family when a token rotated long ago is presented again', async () => {
    const revokeFamily = vi.fn().mockResolvedValue({});
    const { service } = setup({
      findRefreshToken: vi.fn().mockResolvedValue({
        ...tokenRecord({ revokedAt: new Date(NOW.getTime() - ROTATION_GRACE_MS - 1) }),
        user: await user(),
      }),
      hasActiveTokenInFamily: vi.fn().mockResolvedValue(true),
      revokeFamily,
    });

    await expect(service.refresh('raw', {})).rejects.toMatchObject({ status: 401 });
    expect(revokeFamily).toHaveBeenCalledWith('fam-1', NOW);
  });

  it('does not revoke the family for a replay inside the grace window', async () => {
    const revokeFamily = vi.fn();
    const { service } = setup({
      findRefreshToken: vi.fn().mockResolvedValue({
        ...tokenRecord({ revokedAt: new Date(NOW.getTime() - 1_000) }),
        user: await user(),
      }),
      hasActiveTokenInFamily: vi.fn().mockResolvedValue(true),
      revokeFamily,
    });

    await expect(service.refresh('raw', {})).rejects.toMatchObject({ status: 401 });
    expect(revokeFamily).not.toHaveBeenCalled();
  });

  it('treats a replay inside the window as reuse when the family has no live token', async () => {
    const revokeFamily = vi.fn().mockResolvedValue({});
    const { service } = setup({
      findRefreshToken: vi.fn().mockResolvedValue({
        ...tokenRecord({ revokedAt: new Date(NOW.getTime() - 1_000) }),
        user: await user(),
      }),
      hasActiveTokenInFamily: vi.fn().mockResolvedValue(false),
      revokeFamily,
    });

    await expect(service.refresh('raw', {})).rejects.toMatchObject({ status: 401 });
    expect(revokeFamily).toHaveBeenCalled();
  });

  it('rejects when a concurrent request rotated the token first, without revoking', async () => {
    const revokeFamily = vi.fn();
    const { service } = setup({
      findRefreshToken: vi.fn().mockResolvedValue({ ...tokenRecord(), user: await user() }),
      rotateRefreshToken: vi.fn().mockResolvedValue(null),
      revokeFamily,
    });

    await expect(service.refresh('raw', {})).rejects.toMatchObject({ status: 401 });
    expect(revokeFamily).not.toHaveBeenCalled();
  });

  it('ends the family of a deactivated user', async () => {
    const revokeFamily = vi.fn().mockResolvedValue({});
    const { service } = setup({
      findRefreshToken: vi.fn().mockResolvedValue({
        ...tokenRecord(),
        user: await user({ status: 'DEACTIVATED' }),
      }),
      revokeFamily,
    });

    await expect(service.refresh('raw', {})).rejects.toMatchObject({ status: 401 });
    expect(revokeFamily).toHaveBeenCalledWith('fam-1', NOW);
  });

  it('rejects a missing, unknown or expired token', async () => {
    const { service } = setup({
      findRefreshToken: vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...tokenRecord({ expiresAt: NOW }), user: await user() }),
    });
    await expect(service.refresh(undefined, {})).rejects.toMatchObject({ status: 401 });
    await expect(service.refresh('unknown', {})).rejects.toMatchObject({ status: 401 });
    await expect(service.refresh('expired', {})).rejects.toMatchObject({ status: 401 });
  });
});

describe('authService.authenticate', () => {
  it('reads role and org fresh from the database, not from the token', async () => {
    const dbUser = await user({ role: 'VIEWER' });
    const token = await signAccessToken(
      { userId: dbUser.id, orgId: ORG.id, role: 'ADMIN' },
      config.auth.jwtAccessSecret,
      60,
    );
    const { service } = setup({ findUserById: vi.fn().mockResolvedValue(dbUser) });

    await expect(service.authenticate(token)).resolves.toEqual({
      id: dbUser.id,
      orgId: ORG.id,
      role: 'VIEWER',
    });
  });

  it('rejects missing and invalid tokens', async () => {
    const { service } = setup({});
    await expect(service.authenticate(undefined)).rejects.toMatchObject({ status: 401 });
    await expect(service.authenticate('garbage')).rejects.toMatchObject({ status: 401 });
  });
});

describe('authService.forgotPassword', () => {
  it('does nothing visible for unknown emails', async () => {
    const replaceResetToken = vi.fn();
    const { service, mailer } = setup({
      findUserByEmail: vi.fn().mockResolvedValue(null),
      replaceResetToken,
    });

    await expect(service.forgotPassword({ email: 'x@example.com' })).resolves.toBeUndefined();
    expect(replaceResetToken).not.toHaveBeenCalled();
    expect(mailer.sent).toHaveLength(0);
  });

  it('stores a hashed token valid for an hour and emails the raw one', async () => {
    const replaceResetToken = vi.fn().mockResolvedValue([]);
    const { service, mailer } = setup({
      findUserByEmail: vi.fn().mockResolvedValue(await user()),
      replaceResetToken,
    });

    await service.forgotPassword({ email: 'jane.doe@example.com' });

    const [, tokenHash, expiresAt] = replaceResetToken.mock.calls[0]!;
    const raw = decodeURIComponent(/token=([^\s]+)/.exec(mailer.sent[0]!.text)![1]!);
    expect(tokenHash).toBe(hashToken(raw));
    expect(expiresAt).toEqual(new Date(NOW.getTime() + 60 * 60_000));
  });

  it('never fails the request when the email cannot be sent', async () => {
    const failing = createAuthService({
      repository: {
        findUserByEmail: vi.fn().mockResolvedValue(await user()),
        replaceResetToken: vi.fn().mockResolvedValue([]),
      } as unknown as AuthRepository,
      config,
      mailer: { send: vi.fn().mockRejectedValue(new Error('SMTP down')), close: vi.fn() },
      logger: silentLogger,
      now: () => NOW,
    });

    await expect(
      failing.forgotPassword({ email: 'jane.doe@example.com' }),
    ).resolves.toBeUndefined();
  });
});

describe('authService.signup', () => {
  it('maps a unique-constraint race to 409', async () => {
    const { service } = setup({
      emailExists: vi.fn().mockResolvedValue(false),
      createOrgWithAdmin: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' })),
    });

    await expect(
      service.signup(
        {
          orgName: 'Acme',
          name: 'Jane',
          email: 'jane.doe@example.com',
          password: 'long-enough-pw',
        },
        {},
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
});
