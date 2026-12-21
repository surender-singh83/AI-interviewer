import type { Server } from 'node:http';

import type { Logger } from './logger';

export interface ShutdownOptions {
  server: Server;
  logger: Logger;
  timeoutMs: number;
  /** Closed in order after the HTTP server stops accepting connections (e.g. Prisma, Redis). */
  resources: { name: string; close: () => Promise<unknown> }[];
  /** Called if shutdown does not finish in time. Defaults to `process.exit(1)`. */
  forceExit?: () => void;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!server.listening) {
      resolve();
      return;
    }
    // Keep-alive sockets would hold close() open until their timeout. Close idle ones now, and keep
    // sweeping so connections that finish an in-flight request afterwards are closed too.
    const sweep = setInterval(() => server.closeIdleConnections(), 100);
    sweep.unref();
    server.close((err) => {
      clearInterval(sweep);
      if (err) reject(err);
      else resolve();
    });
    server.closeIdleConnections();
  });
}

/**
 * Returns an idempotent shutdown function: stop accepting connections, let in-flight requests
 * finish, then close resources. The event loop then drains and the process exits on its own;
 * the force-exit timer is unref'd so it never keeps a clean process alive.
 */
export function createShutdown(options: ShutdownOptions): (reason: string) => Promise<void> {
  const { server, logger, timeoutMs, resources, forceExit = () => process.exit(1) } = options;
  let inProgress: Promise<void> | undefined;

  return (reason) => {
    inProgress ??= (async () => {
      logger.info({ reason }, 'Shutting down');
      const timer = setTimeout(() => {
        logger.error({ timeoutMs }, 'Graceful shutdown timed out, forcing exit');
        forceExit();
      }, timeoutMs);
      timer.unref();

      try {
        await closeServer(server);
        for (const resource of resources) {
          try {
            await resource.close();
          } catch (err) {
            logger.error({ err, resource: resource.name }, 'Failed to close resource');
            process.exitCode = 1;
          }
        }
        logger.info('Shutdown complete');
      } finally {
        clearTimeout(timer);
      }
    })();
    return inProgress;
  };
}

/** Wires SIGTERM (containers) and SIGINT (Ctrl+C) to the shutdown function. */
export function handleShutdownSignals(shutdown: (reason: string) => Promise<void>): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => void shutdown(signal));
  }
}
