import type { PingEchoRequest } from '@aiinterviewer/shared';
import type { Request, RequestHandler, Response } from 'express';

import type { PingService } from './ping.service';

/**
 * Thin HTTP adapter: read validated input, call the service, send the result. No business logic.
 * Express 5 forwards rejected promises to the error handler, so no try/catch is needed.
 */
export function createPingController(service: PingService) {
  const ping: RequestHandler = async (_req, res) => {
    res.json(await service.ping());
  };

  // Body already parsed by validate({ body: pingEchoRequestSchema }).
  const echo = (req: Request<object, unknown, PingEchoRequest>, res: Response) => {
    res.json(service.echo(req.body));
  };

  return { ping, echo };
}
