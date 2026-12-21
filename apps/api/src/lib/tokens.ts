import { createHash, randomBytes } from 'node:crypto';

/**
 * Opaque secret tokens (refresh tokens, password reset, invites). The raw value goes to the client
 * once (cookie or email link); only its SHA-256 hash is stored, so a database leak exposes nothing
 * usable. 32 random bytes = 256 bits, so a fast hash is sufficient (no need for argon2 here).
 */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A new token together with the hash to persist. */
export function createToken(): { token: string; tokenHash: string } {
  const token = generateToken();
  return { token, tokenHash: hashToken(token) };
}
