import { describe, expect, it, vi } from 'vitest';

import { createPingService } from '../ping.service';

describe('pingService', () => {
  const dbTime = new Date('2026-01-01T10:00:00.000Z');
  const serverTime = new Date('2026-01-01T10:00:01.000Z');

  it('ping returns pong with server and database time', async () => {
    const repository = { getDatabaseTime: vi.fn().mockResolvedValue(dbTime) };
    const service = createPingService(repository, () => serverTime);

    await expect(service.ping()).resolves.toEqual({
      message: 'pong',
      serverTime: '2026-01-01T10:00:01.000Z',
      databaseTime: '2026-01-01T10:00:00.000Z',
    });
  });

  it('ping propagates repository failures', async () => {
    const repository = { getDatabaseTime: vi.fn().mockRejectedValue(new Error('db down')) };
    await expect(createPingService(repository).ping()).rejects.toThrow('db down');
  });

  it('echo returns the message and its length', () => {
    const service = createPingService({ getDatabaseTime: vi.fn() });
    expect(service.echo({ message: 'hello' })).toEqual({ echo: 'hello', length: 5 });
  });
});
