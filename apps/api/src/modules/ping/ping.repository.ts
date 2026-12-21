import type { PrismaClient } from '../../lib/prisma';

/**
 * Data access only. The only layer allowed to use Prisma. Tenant-owned queries (F04+) must filter
 * by `orgId` here.
 */
export function createPingRepository(prisma: PrismaClient) {
  return {
    async getDatabaseTime(): Promise<Date> {
      const rows = await prisma.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
      const now = rows[0]?.now;
      if (!now) throw new Error('Database returned no time');
      return now;
    },
  };
}

export type PingRepository = ReturnType<typeof createPingRepository>;
