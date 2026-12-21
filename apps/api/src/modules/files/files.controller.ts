import type { Request, Response } from 'express';

import { sendFile } from '../../lib/send-file';
import { getAuth } from '../../middleware/auth';

import type { FilesService } from './files.service';

export function createFilesController(service: FilesService) {
  const resumeLink = async (req: Request<{ id: string }>, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(await service.resumeLink(getAuth(req).scope, req.params.id));
  };

  const download = async (req: Request<{ token: string }>, res: Response) => {
    // The token is in the URL: never pass it on to another site.
    res.setHeader('Referrer-Policy', 'no-referrer');
    sendFile(res, await service.download(req.params.token));
  };

  return { resumeLink, download };
}

export type FilesController = ReturnType<typeof createFilesController>;
