import type { PingEchoRequest, PingEchoResponse, PingResponse } from '@aiinterviewer/shared';

import type { PingRepository } from './ping.repository';

/** Business logic. Knows nothing about HTTP; throws AppError subclasses for expected failures. */
export function createPingService(repository: PingRepository, now: () => Date = () => new Date()) {
  return {
    async ping(): Promise<PingResponse> {
      const databaseTime = await repository.getDatabaseTime();
      return {
        message: 'pong',
        serverTime: now().toISOString(),
        databaseTime: databaseTime.toISOString(),
      };
    },

    echo(input: PingEchoRequest): PingEchoResponse {
      return { echo: input.message, length: input.message.length };
    },
  };
}

export type PingService = ReturnType<typeof createPingService>;
