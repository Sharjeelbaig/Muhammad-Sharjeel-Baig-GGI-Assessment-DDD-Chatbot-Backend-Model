import express, { Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import pinoHttp from 'pino-http';
import { env } from './config/env';
import { logger } from './shared/logging/logger';
import { requestContext } from './shared/http/context.middleware';
import { requireJson } from './shared/http/content-type.middleware';
import { requestTimeout } from './shared/http/timeout.middleware';
import { globalLimiter } from './shared/http/rate-limit';
import { errorHandler } from './shared/http/error.middleware';
import { authMiddleware } from './shared/security/auth.middleware';
import { healthRouter } from './observability/health.router';
import { buildContainer, Container } from './composition-root';

const corsAllowlist = env.CORS_ORIGINS.split(',')
  .map((o) => o.trim())
  .filter(Boolean);

/**
 * Returns the app instead of listening, so integration tests can mount it
 * in-process with supertest.
 *
 * Middleware order is a security property, not a style choice: context and
 * logging first so everything downstream is traceable, the edge protections
 * before any parsing, authentication before any feature router, and the error
 * handler last so every throw lands in one place.
 */
export function createApp(container: Container = buildContainer()): Express {
  const app = express();

  app.set('trust proxy', 1); // rate limiting keys on the real client IP

  app.use(requestContext);
  app.use(pinoHttp({ logger })); // method, path, status and responseTime

  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        // No Origin header means a non-browser client (curl, server-to-server).
        if (!origin || corsAllowlist.includes(origin)) return cb(null, true);
        return cb(new Error('Origin not allowed'));
      },
      credentials: false,
    }),
  );

  app.use(express.json({ limit: env.MAX_BODY_BYTES }));
  app.use(requireJson);
  app.use(requestTimeout);

  // Liveness sits outside /api so orchestrators can probe without a token. It
  // returns only up/down, so it is not a bypassable data endpoint.
  app.use(healthRouter());

  // Everything below this line requires a verified token *and* a valid proof.
  app.use('/api', globalLimiter);
  app.use('/api', authMiddleware(container.users));

  app.use('/api/v1', container.routers.chat);
  app.use('/api/v1', container.routers.subscriptions);
  app.use('/api/v1', container.routers.metrics);

  app.use(errorHandler); // must be last
  return app;
}
