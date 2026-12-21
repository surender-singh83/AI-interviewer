import type { Redis } from '../../lib/redis';

// F09-S8 — one browser tab at a time holds a live interview. The holder is a lease in Redis
// (`connection id`, expiring `ttlMs` after its last request or heartbeat); other tabs get a
// read-only view until it expires or the candidate takes over. The lease guards the UI only: the
// transcript itself is protected by the optimistic lock on `nextSeq` (S5), whatever Redis says.

export interface SessionConnections {
  /**
   * Makes `connectionId` the holder of the session, or keeps it there and extends the lease.
   * Returns false when another tab holds it, unless `takeOver` moves it to this one.
   */
  claim(
    sessionId: string,
    connectionId: string,
    options?: { takeOver?: boolean },
  ): Promise<boolean>;
}

/** Atomic check-and-set: take a free lease, renew our own, or replace another on take-over. */
const CLAIM_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if current == false or current == ARGV[1] or ARGV[3] == '1' then
  redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
  return 1
end
return 0`;

const leaseKey = (sessionId: string) => `interview-session:connection:${sessionId}`;

export function createRedisSessionConnections(
  redis: Pick<Redis, 'eval'>,
  ttlMs: number,
): SessionConnections {
  return {
    async claim(sessionId, connectionId, options = {}) {
      const result = await redis.eval(
        CLAIM_SCRIPT,
        1,
        leaseKey(sessionId),
        connectionId,
        String(ttlMs),
        options.takeOver ? '1' : '0',
      );
      return result === 1;
    },
  };
}
