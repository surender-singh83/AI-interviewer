import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';

import { InvalidTokenError, signAccessToken, verifyAccessToken } from '../jwt';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../password';
import { createToken, generateToken, hashToken } from '../tokens';

const SECRET = 'unit-test-secret-that-is-long-enough-123';
const claims = {
  userId: '6f1c1a52-8f0e-4c8e-9d0c-1f7d6a2b3c4d',
  orgId: '0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d',
  role: 'RECRUITER' as const,
};

describe('password', () => {
  it('hashes with argon2id and verifies', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).toMatch(/^\$argon2id\$/);
    await expect(verifyPassword(hash, 'correct horse battery')).resolves.toBe(true);
    await expect(verifyPassword(hash, 'wrong password!!')).resolves.toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same-password')).not.toBe(await hashPassword('same-password'));
  });

  it('returns false for a malformed hash instead of throwing', async () => {
    await expect(verifyPassword('not-a-hash', 'whatever')).resolves.toBe(false);
  });

  it('dummy verification always fails', async () => {
    await expect(verifyAgainstDummy('anything')).resolves.toBe(false);
  });
});

describe('tokens', () => {
  it('generates 256-bit url-safe tokens that never repeat', () => {
    const a = generateToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateToken()).not.toBe(a);
  });

  it('hashes deterministically with SHA-256 and never returns the raw token', () => {
    const { token, tokenHash } = createToken();
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash).toBe(hashToken(token));
    expect(tokenHash).not.toContain(token);
  });
});

describe('jwt', () => {
  it('round-trips claims', async () => {
    const token = await signAccessToken(claims, SECRET, 60);
    await expect(verifyAccessToken(token, SECRET)).resolves.toEqual(claims);
  });

  it('keeps PII out of the token payload', async () => {
    const token = await signAccessToken(claims, SECRET, 60);
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
    expect(Object.keys(payload).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'org', 'role', 'sub']);
  });

  it('rejects a token signed with another secret', async () => {
    const token = await signAccessToken(claims, 'another-secret-that-is-also-long-enough', 60);
    await expect(verifyAccessToken(token, SECRET)).rejects.toMatchObject({ reason: 'invalid' });
  });

  it('reports expired tokens as expired', async () => {
    const token = await new SignJWT({ org: claims.orgId, role: claims.role })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.userId)
      .setIssuer('aiinterviewer-api')
      .setAudience('aiinterviewer-web')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 120)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(SECRET));
    await expect(verifyAccessToken(token, SECRET)).rejects.toMatchObject({ reason: 'expired' });
  });

  it('rejects garbage, alg=none and tampered payloads', async () => {
    await expect(verifyAccessToken('not.a.jwt', SECRET)).rejects.toBeInstanceOf(InvalidTokenError);

    const [, payload] = (await signAccessToken(claims, SECRET, 60)).split('.');
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${payload}.`;
    await expect(verifyAccessToken(none, SECRET)).rejects.toBeInstanceOf(InvalidTokenError);

    const token = await signAccessToken(claims, SECRET, 60);
    const [h, , s] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...claims, role: 'ADMIN' })).toString('base64url');
    await expect(verifyAccessToken(`${h}.${forged}.${s}`, SECRET)).rejects.toBeInstanceOf(
      InvalidTokenError,
    );
  });
});
