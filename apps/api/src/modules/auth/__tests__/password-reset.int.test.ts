import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { loginAgent } from '../../../test/auth-helpers';
import { createOrg, createUser, DEFAULT_PASSWORD } from '../../../test/factories';
import { setupIntegration } from '../../../test/integration/setup';

const ctx = setupIntegration();

const EMAIL = 'jane.doe@example.com';

function resetTokenFromLastEmail(): string {
  const match = /reset-password\?token=([A-Za-z0-9_%-]+)/.exec(ctx.mail.at(-1)?.text ?? '');
  if (!match?.[1]) throw new Error('No reset link in the last email');
  return decodeURIComponent(match[1]);
}

async function seedUser() {
  const org = await createOrg(ctx.prisma);
  return createUser(ctx.prisma, { orgId: org.id, email: EMAIL });
}

const forgot = (email: string) =>
  request(ctx.app).post('/api/v1/auth/forgot-password').send({ email });
const reset = (token: string, password = 'a-brand-new-password') =>
  request(ctx.app).post('/api/v1/auth/reset-password').send({ token, password });

describe('password reset (S7)', () => {
  it('answers identically for known and unknown emails, emailing only real users', async () => {
    await seedUser();

    const unknown = await forgot('nobody@example.com');
    const known = await forgot('JANE.DOE@example.com');

    expect(unknown.status).toBe(204);
    expect(known.status).toBe(204);
    expect(ctx.mail).toHaveLength(1);
    expect(ctx.mail[0]).toMatchObject({ to: EMAIL });
    expect(ctx.mail[0]!.text).toContain('http://localhost:3000/reset-password?token=');
  });

  it('sets the new password, works once, and signs out existing sessions', async () => {
    const user = await seedUser();
    const existingSession = await loginAgent(ctx.app, EMAIL);
    await forgot(EMAIL).expect(204);
    const token = resetTokenFromLastEmail();

    await reset(token).expect(204);
    // F12-S4: the reset is in the organisation's audit trail (ids only).
    expect(
      await ctx.prisma.auditLog.count({
        where: { orgId: user.orgId, action: 'PASSWORD_RESET', actorId: user.id },
      }),
    ).toBe(1);

    await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: EMAIL, password: DEFAULT_PASSWORD })
      .expect(401);
    await loginAgent(ctx.app, EMAIL, 'a-brand-new-password');
    await existingSession.post('/api/v1/auth/refresh').expect(401);

    const again = await reset(token, 'yet-another-password');
    expect(again.status).toBe(400);
    expect(again.body.error.message).toMatch(/invalid or has expired/);
  });

  it('rejects an expired link', async () => {
    await seedUser();
    await forgot(EMAIL).expect(204);
    await ctx.prisma.passwordResetToken.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await reset(resetTokenFromLastEmail()).expect(400);
  });

  it('only the most recent link works', async () => {
    await seedUser();
    await forgot(EMAIL).expect(204);
    const first = resetTokenFromLastEmail();
    await forgot(EMAIL).expect(204);
    const second = resetTokenFromLastEmail();

    await reset(first).expect(400);
    await reset(second).expect(204);
  });

  it('applies the new-password rules from the shared schema', async () => {
    await seedUser();
    await forgot(EMAIL).expect(204);

    const res = await reset(resetTokenFromLastEmail(), 'short');
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toMatchObject({ path: 'password' });
  });

  it('does not email deactivated users', async () => {
    const org = await createOrg(ctx.prisma);
    await createUser(ctx.prisma, { orgId: org.id, email: EMAIL, status: 'DEACTIVATED' });

    await forgot(EMAIL).expect(204);
    expect(ctx.mail).toHaveLength(0);
  });
});
