import { USER_ROLES, type UserRole } from '@aiinterviewer/shared';
import { errors, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

const ISSUER = 'aiinterviewer-api';
const AUDIENCE = 'aiinterviewer-web';
const ALG = 'HS256';

/** What the access token asserts. Kept minimal: no PII (email, name) in tokens. */
export interface AccessTokenClaims {
  userId: string;
  orgId: string;
  role: UserRole;
}

const payloadSchema = z.object({
  sub: z.uuid(),
  org: z.uuid(),
  role: z.enum(USER_ROLES),
});

export class InvalidTokenError extends Error {
  constructor(readonly reason: 'expired' | 'invalid') {
    super(`Access token ${reason}`);
    this.name = 'InvalidTokenError';
  }
}

function key(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export function signAccessToken(
  claims: AccessTokenClaims,
  secret: string,
  ttlSeconds: number,
): Promise<string> {
  return new SignJWT({ org: claims.orgId, role: claims.role })
    .setProtectedHeader({ alg: ALG })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(key(secret));
}

/** Throws InvalidTokenError for anything other than a valid, unexpired token we issued. */
export async function verifyAccessToken(token: string, secret: string): Promise<AccessTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: [ALG],
    });
    const parsed = payloadSchema.parse(payload);
    return { userId: parsed.sub, orgId: parsed.org, role: parsed.role };
  } catch (err) {
    throw new InvalidTokenError(err instanceof errors.JWTExpired ? 'expired' : 'invalid');
  }
}

// --- Candidate session (F06-S7) ---
// Issued after consent; valid only for one application. A different audience means a candidate
// token can never pass as a staff access token, and vice versa.

const CANDIDATE_AUDIENCE = 'aiinterviewer-candidate';

export interface CandidateSessionClaims {
  applicationId: string;
  inviteId: string;
}

const candidatePayloadSchema = z.object({ sub: z.uuid(), inv: z.uuid() });

export function signCandidateSessionToken(
  claims: CandidateSessionClaims,
  secret: string,
  ttlSeconds: number,
): Promise<string> {
  return new SignJWT({ inv: claims.inviteId })
    .setProtectedHeader({ alg: ALG })
    .setSubject(claims.applicationId)
    .setIssuer(ISSUER)
    .setAudience(CANDIDATE_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(key(secret));
}

export async function verifyCandidateSessionToken(
  token: string,
  secret: string,
): Promise<CandidateSessionClaims> {
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      issuer: ISSUER,
      audience: CANDIDATE_AUDIENCE,
      algorithms: [ALG],
    });
    const parsed = candidatePayloadSchema.parse(payload);
    return { applicationId: parsed.sub, inviteId: parsed.inv };
  } catch (err) {
    throw new InvalidTokenError(err instanceof errors.JWTExpired ? 'expired' : 'invalid');
  }
}
