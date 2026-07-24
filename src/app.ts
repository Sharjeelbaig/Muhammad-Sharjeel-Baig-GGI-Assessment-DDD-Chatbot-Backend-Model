import express, { Express, Request, Response } from 'express';
import pinoHttp from 'pino-http';
import { logger } from './shared/logging/logger';
import { requestContext } from './shared/http/context.middleware';
import { errorHandler } from './shared/http/error.middleware';
import { ok } from './shared/http/response';
import { pingDb } from './shared/db/prisma';

export function createApp(): Express {
  const app = express();
  app.use(requestContext);
  app.use(pinoHttp({ logger }));
  app.use(express.json());

  app.get('/health', async (_req: Request, res: Response) => {
    const dbOk = await pingDb();
    ok(res, { status: 'ok', db: dbOk ? 'connected' : 'down' });
  });

  app.use(errorHandler);
  return app;
}
