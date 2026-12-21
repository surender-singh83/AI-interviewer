import type { Request, Response } from 'express';

/** What an `event: error` carries: a user-safe message, or a full error object. */
export type SseErrorPayload = string | ({ message: string } & Record<string, unknown>);

/**
 * Server-Sent Events writer (F07-S5; used by the live interview in F09). Sends each item from
 * `source` as one `data:` event (JSON), then `event: end`. A failure becomes `event: error` with a
 * user-safe payload (headers are already sent, so the normal error envelope is not possible).
 * If the client disconnects, iteration stops, which lets the source clean up.
 */
export async function sendSse<T>(
  req: Request,
  res: Response,
  source: AsyncIterable<T>,
  toError: (err: unknown) => SseErrorPayload,
): Promise<void> {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Connection', 'keep-alive');
  // Disable proxy buffering (nginx) so tokens reach the browser as they are produced.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  let closed = false;
  // The response closes when the client goes away (or once we end it).
  res.on('close', () => {
    closed = true;
  });

  const iterator = source[Symbol.asyncIterator]();
  try {
    while (!closed) {
      const { value, done } = await iterator.next();
      if (done) break;
      res.write(`data: ${JSON.stringify(value)}\n\n`);
    }
    if (closed) await iterator.return?.();
    else res.write('event: end\ndata: {}\n\n');
  } catch (err) {
    if (!closed) {
      const payload = toError(err);
      const data = typeof payload === 'string' ? { message: payload } : payload;
      res.write(`event: error\ndata: ${JSON.stringify(data)}\n\n`);
    }
  } finally {
    res.end();
  }
}

/**
 * Waits for the first item before anything is sent (F09-S6). Errors raised up to that point
 * (validation, 409 conflicts, a model that fails before its first token) reject here, so the route
 * can still answer with a normal HTTP error. The returned stream replays the first item, then the
 * rest; stopping it early also stops `source`.
 */
export async function prefetchFirst<T>(source: AsyncIterable<T>): Promise<AsyncIterable<T>> {
  const iterator = source[Symbol.asyncIterator]();
  const first = await iterator.next();
  return (async function* () {
    try {
      if (first.done) return;
      yield first.value;
      for (;;) {
        const next = await iterator.next();
        if (next.done) return;
        yield next.value;
      }
    } finally {
      await iterator.return?.();
    }
  })();
}
