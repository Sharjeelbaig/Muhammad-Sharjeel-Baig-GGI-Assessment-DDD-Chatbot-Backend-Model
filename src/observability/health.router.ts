import { Router } from 'express';
import { pingDb } from '../shared/db/prisma';

/**
 * Liveness/readiness for orchestrators. Deliberately unauthenticated, and
 * deliberately says nothing beyond whether the process and its database are
 * reachable — there is no business data here to leak.
 */
export function healthRouter(): Router {
  const r = Router();

  r.get('/health', (_req, res, next) => {
    void pingDb()
      .then((db) => {
        res.status(db ? 200 : 503).json({
          data: { status: db ? 'ok' : 'degraded', checks: { db: db ? 'up' : 'down' } },
        });
      })
      .catch(next);
  });

  return r;
}
