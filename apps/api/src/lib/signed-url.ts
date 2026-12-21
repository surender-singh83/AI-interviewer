import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

// F12-S6 — short-lived signed links to stored files. The token names one FileAsset in one
// organisation and expires; it is the only credential, so it is single-purpose and short-lived.
// With S3 / Azure Blob (F14) the same call returns the provider's pre-signed URL instead.

export interface FileUrlClaims {
  fileId: string;
  orgId: string;
  /** Expiry, seconds since the epoch. */
  exp: number;
}

export interface FileUrlSigner {
  sign(claims: Omit<FileUrlClaims, 'exp'>, ttlSeconds: number): { token: string; expiresAt: Date };
  /** The claims, or null if the token is malformed, tampered with or expired. */
  verify(token: string): FileUrlClaims | null;
}

const b64 = (buf: Buffer) => buf.toString('base64url');

export function createFileUrlSigner(
  masterSecret: string,
  now: () => number = () => Date.now(),
): FileUrlSigner {
  // A key of its own, derived from the master secret, so file links can't be confused with JWTs.
  const key = Buffer.from(hkdfSync('sha256', masterSecret, 'aiinterviewer', 'file-urls/v1', 32));
  const mac = (payload: string) => createHmac('sha256', key).update(payload).digest();

  return {
    sign(claims, ttlSeconds) {
      const exp = Math.floor(now() / 1000) + ttlSeconds;
      const payload = b64(
        Buffer.from(JSON.stringify({ f: claims.fileId, o: claims.orgId, e: exp })),
      );
      return { token: `${payload}.${b64(mac(payload))}`, expiresAt: new Date(exp * 1000) };
    },
    verify(token) {
      const [payload, signature, extra] = token.split('.');
      if (!payload || !signature || extra !== undefined) return null;
      const expected = mac(payload);
      const given = Buffer.from(signature, 'base64url');
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
          f?: unknown;
          o?: unknown;
          e?: unknown;
        };
        if (
          typeof data.f !== 'string' ||
          typeof data.o !== 'string' ||
          typeof data.e !== 'number'
        ) {
          return null;
        }
        if (data.e * 1000 <= now()) return null;
        return { fileId: data.f, orgId: data.o, exp: data.e };
      } catch {
        return null;
      }
    },
  };
}
