import type { AuthenticatedUser } from '../middleware/auth';
import type { CandidateIdentity } from '../modules/candidate-access/candidate-access.service';

declare global {
  namespace Express {
    interface Request {
      /** Set by `requireAuth`. Use `getAuth(req)` in handlers behind it. */
      user?: AuthenticatedUser;
      /** Tenant of the authenticated user; pass it to every tenant-scoped repository call. */
      orgId?: string;
      /** Set by `requireCandidate` (F09). Use `getCandidate(req)` in handlers behind it. */
      candidate?: CandidateIdentity;
    }
  }
}

export {};
