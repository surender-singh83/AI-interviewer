import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client';

export { PrismaClient };

/**
 * Creates the Prisma client. server.ts creates exactly one per process and injects it into the
 * app, so the client is a singleton without a module-level global. Use it only in repositories.
 */
export function createPrismaClient(
  databaseUrl: string,
  options: { poolMax?: number } = {},
): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: databaseUrl,
      ...(options.poolMax ? { max: options.poolMax } : {}),
    }),
  });
}

/** True for a Prisma unique-constraint violation (P2002), e.g. a duplicate email. */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}
