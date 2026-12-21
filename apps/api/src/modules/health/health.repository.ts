import type { PrismaClient } from '../../lib/prisma';
import type { Redis } from '../../lib/redis';

export function createHealthRepository(prisma: PrismaClient, redis: Redis) {
  return {
    async pingDatabase(): Promise<void> {
      await prisma.$queryRaw`SELECT 1`;
    },

    async pingRedis(): Promise<void> {
      if (redis.status !== 'ready') throw new Error(`Redis is ${redis.status}`);
      await redis.ping();
    },
  };
}

export type HealthRepository = ReturnType<typeof createHealthRepository>;
