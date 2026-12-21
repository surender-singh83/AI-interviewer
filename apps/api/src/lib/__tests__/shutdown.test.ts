import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app';
import { silentLogger, testDeps } from '../../test/helpers';
import { createShutdown } from '../shutdown';

function listen(server: Server): Promise<number> {
  return new Promise((resolve) =>
    server.listen(0, () => resolve((server.address() as AddressInfo).port)),
  );
}

function liveHandles(): string[] {
  return process
    .getActiveResourcesInfo()
    .filter((type) => type === 'TCPServerWrap' || type === 'TCPSocketWrap');
}

describe('createShutdown', () => {
  it('stops the server, then closes resources in order, leaving no sockets open', async () => {
    const before = liveHandles().length;
    const server = createApp(testDeps()).listen(0);
    await new Promise((r) => server.once('listening', r));

    const order: string[] = [];
    const shutdown = createShutdown({
      server,
      logger: silentLogger,
      timeoutMs: 1_000,
      resources: [
        { name: 'prisma', close: async () => void order.push('prisma') },
        { name: 'redis', close: async () => void order.push('redis') },
      ],
    });

    await shutdown('SIGTERM');

    expect(server.listening).toBe(false);
    expect(order).toEqual(['prisma', 'redis']);
    // The OS handle is released asynchronously after the close callback.
    await vi.waitFor(() => expect(liveHandles().length).toBe(before), { timeout: 1_000 });
  });

  it('lets an in-flight keep-alive request finish, then closes its connection promptly', async () => {
    const forceExit = vi.fn();
    let release!: () => void;
    const server = createServer((_req, res) => {
      new Promise<void>((r) => (release = r)).then(() => res.end('done'));
    });
    const port = await listen(server);

    const response = new Promise<string>((resolve) => {
      httpRequest({ port, path: '/' }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve(body));
      }).end();
    });
    await vi.waitFor(() => expect(release).toBeDefined());

    const shutdown = createShutdown({
      server,
      logger: silentLogger,
      timeoutMs: 1_000,
      resources: [],
      forceExit,
    });
    const started = Date.now();
    const done = shutdown('SIGTERM');
    release();

    await expect(response).resolves.toBe('done');
    await done;
    expect(server.listening).toBe(false);
    // Well under the 5s keep-alive timeout, and without needing a forced exit.
    expect(Date.now() - started).toBeLessThan(800);
    expect(forceExit).not.toHaveBeenCalled();
  });

  it('is idempotent when signalled twice', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const server = createServer();
    await listen(server);
    const shutdown = createShutdown({
      server,
      logger: silentLogger,
      timeoutMs: 1_000,
      resources: [{ name: 'x', close }],
    });

    await Promise.all([shutdown('SIGTERM'), shutdown('SIGINT')]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('keeps closing the remaining resources if one fails', async () => {
    const redisClose = vi.fn().mockResolvedValue(undefined);
    const server = createServer();
    await listen(server);
    const shutdown = createShutdown({
      server,
      logger: silentLogger,
      timeoutMs: 1_000,
      resources: [
        { name: 'prisma', close: () => Promise.reject(new Error('boom')) },
        { name: 'redis', close: redisClose },
      ],
    });

    await shutdown('SIGTERM');
    expect(redisClose).toHaveBeenCalled();
    process.exitCode = undefined;
  });

  it('forces exit when a resource hangs past the timeout', async () => {
    const forceExit = vi.fn();
    const server = createServer();
    await listen(server);
    const shutdown = createShutdown({
      server,
      logger: silentLogger,
      timeoutMs: 30,
      resources: [{ name: 'stuck', close: () => new Promise(() => {}) }],
      forceExit,
    });

    void shutdown('SIGTERM');
    await vi.waitFor(() => expect(forceExit).toHaveBeenCalledTimes(1));
  });
});
