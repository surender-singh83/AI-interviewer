import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';

import type { Logger } from './logger';
import type { Redis } from './redis';

/**
 * Fixed-window rate-limit counters in Redis, shared by every API instance.
 *
 * Written against our ioredis client instead of `rate-limit-redis`, which loads a Lua script at
 * construction and fails while Redis is still connecting (our client disables the offline queue).
 * If Redis is unavailable, `increment` logs and rejects; limiters use `passOnStoreError` to fail
 * open. `decrement` never rejects (it runs after the response, where nobody could handle it).
 */
export class RedisRateLimitStore implements Store {
  readonly localKeys = false;
  readonly prefix: string;
  private windowMs = 60_000;

  constructor(
    private readonly redis: Redis,
    prefix: string,
    private readonly logger?: Logger,
  ) {
    this.prefix = `rl:${prefix}:`;
  }

  private warn(err: unknown): void {
    this.logger?.warn(
      { limiter: this.prefix, reason: err instanceof Error ? err.message : 'unknown' },
      'Rate limit store unavailable; request allowed',
    );
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private key(key: string): string {
    return this.prefix + key;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    try {
      const k = this.key(key);
      const results = await this.redis.multi().incr(k).pttl(k).exec();
      if (!results) throw new Error('Rate limit transaction aborted');
      const [[incrErr, hits], [ttlErr, ttl]] = results as [
        [Error | null, number],
        [Error | null, number],
      ];
      if (incrErr ?? ttlErr) throw incrErr ?? ttlErr;

      let remainingMs = ttl;
      if (ttl < 0) {
        // First hit in this window (or key lost its TTL): start the window now.
        await this.redis.pexpire(k, this.windowMs);
        remainingMs = this.windowMs;
      }
      return { totalHits: hits, resetTime: new Date(Date.now() + remainingMs) };
    } catch (err) {
      this.warn(err);
      throw err;
    }
  }

  async decrement(key: string): Promise<void> {
    try {
      const k = this.key(key);
      const hits = await this.redis.decr(k);
      if (hits <= 0) await this.redis.del(k);
    } catch (err) {
      this.warn(err);
    }
  }

  async resetKey(key: string): Promise<void> {
    await this.redis.del(this.key(key));
  }
}
