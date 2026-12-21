import type { AuthUser, SessionResponse } from '@aiinterviewer/shared';

/** Fields every user row has; works for Prisma results with or without relations. */
interface UserRow {
  id: string;
  email: string;
  name: string;
  role: AuthUser['role'];
  status: AuthUser['status'];
  lastLoginAt: Date | null;
}

/** Public shape of a user. Never includes the password hash. */
export function toAuthUser(user: UserRow): AuthUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
  };
}

export function toSessionResponse(
  user: UserRow & { org: { id: string; name: string } },
): SessionResponse {
  return { user: toAuthUser(user), org: { id: user.org.id, name: user.org.name } };
}
