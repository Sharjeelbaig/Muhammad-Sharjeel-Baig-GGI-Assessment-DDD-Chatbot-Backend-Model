# Lesson 02 — Foundation: Config, Errors, Logging

**Goal:** build the three cross-cutting pieces every later lesson leans on:
validated environment config, a typed error system with a single JSON response
shape, and structured request-scoped logging.

Do this before features. It's boring plumbing that makes everything after it clean.

---

## Concepts

- **Fail fast on config.** If a required env var is missing, the app should refuse
  to start with a clear message — not crash at 3am on the first request. We
  validate `process.env` with Zod at boot.
- **Typed errors, one envelope.** Every error the client sees has the same JSON
  shape and a machine-readable `code`. The assessment requires "structured, typed
  error responses" and "centralized error handling with structured JSON responses".
- **Request-scoped context.** Logs must include a request id and user id
  (requirement). We use `AsyncLocalStorage` so any function can log with the
  current request's id without passing it around everywhere.

---

## Step 1 — Environment config (`src/config/env.ts`)

```ts
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url().optional(), // required once Prisma is wired (L03)

  // Auth (Lesson 06)
  OIDC_ISSUER: z.string().url().optional(),
  OIDC_AUDIENCE: z.string().optional(),
  OIDC_JWKS_URI: z.string().url().optional(),

  // Security
  CORS_ORIGINS: z.string().default(''), // comma-separated allowlist
  REQUEST_TIMEOUT_MS: z.coerce.number().default(10_000),
  MAX_BODY_BYTES: z.coerce.number().default(100_000),

  // Billing simulation (Lesson 09)
  PAYMENT_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0.2),
});

export type Env = z.infer<typeof EnvSchema>;

export const env: Env = (() => {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    // eslint-disable-next-line no-console
    console.error('Invalid environment:', parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  return parsed.data;
})();
```

Create `.env.example` (commit this) and `.env` (git-ignored):

```
NODE_ENV=development
PORT=3000
DATABASE_URL=postgresql://ggi:ggi@localhost:5432/ggi?schema=public
OIDC_ISSUER=https://YOUR_TENANT.auth0.com/
OIDC_AUDIENCE=https://api.ggi.local
OIDC_JWKS_URI=https://YOUR_TENANT.auth0.com/.well-known/jwks.json
CORS_ORIGINS=http://localhost:3000
REQUEST_TIMEOUT_MS=10000
MAX_BODY_BYTES=100000
PAYMENT_FAILURE_RATE=0.2
```

> **Why validate env?** Interviewers love this: "config is validated at startup, so
> a misconfigured deploy fails immediately and loudly instead of failing subtly per
> request."

## Step 2 — Error codes and the base error (`src/shared/errors/`)

`error-codes.ts` — one enum the whole app shares:

```ts
export enum ErrorCode {
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  UNAUTHENTICATED = 'UNAUTHENTICATED',
  REPLAY_DETECTED = 'REPLAY_DETECTED',
  FORBIDDEN = 'FORBIDDEN',
  NOT_FOUND = 'NOT_FOUND',
  QUOTA_EXCEEDED = 'QUOTA_EXCEEDED',
  CONFLICT = 'CONFLICT',
  PAYLOAD_TOO_LARGE = 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE = 'UNSUPPORTED_MEDIA_TYPE',
  RATE_LIMITED = 'RATE_LIMITED',
  REQUEST_TIMEOUT = 'REQUEST_TIMEOUT',
  INTERNAL_ERROR = 'INTERNAL_ERROR',
}

export const STATUS_FOR: Record<ErrorCode, number> = {
  [ErrorCode.VALIDATION_ERROR]: 400,
  [ErrorCode.UNAUTHENTICATED]: 401,
  [ErrorCode.REPLAY_DETECTED]: 401,
  [ErrorCode.FORBIDDEN]: 403,
  [ErrorCode.NOT_FOUND]: 404,
  [ErrorCode.QUOTA_EXCEEDED]: 402,
  [ErrorCode.CONFLICT]: 409,
  [ErrorCode.PAYLOAD_TOO_LARGE]: 413,
  [ErrorCode.UNSUPPORTED_MEDIA_TYPE]: 415,
  [ErrorCode.RATE_LIMITED]: 429,
  [ErrorCode.REQUEST_TIMEOUT]: 503,
  [ErrorCode.INTERNAL_ERROR]: 500,
};
```

`app-error.ts` — the base every domain error extends. **Lives in `shared/domain`
conceptually, imports nothing external:**

```ts
import { ErrorCode } from './error-codes';

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

// Handy typed subclasses used across the domain:
export class ForbiddenError extends AppError {
  constructor(msg = 'Forbidden', details?: Record<string, unknown>) {
    super(ErrorCode.FORBIDDEN, msg, details);
  }
}
export class NotFoundError extends AppError {
  constructor(msg = 'Not found', details?: Record<string, unknown>) {
    super(ErrorCode.NOT_FOUND, msg, details);
  }
}
export class QuotaExceededError extends AppError {
  constructor(details?: Record<string, unknown>) {
    super(ErrorCode.QUOTA_EXCEEDED, 'No free or subscription quota remaining', details);
  }
}
```

> **Key idea:** your *domain* throws `AppError` subclasses (pure, no HTTP). A single
> HTTP error handler (next step) translates them to status codes. The domain never
> mentions status 402.

## Step 3 — Request context (`src/shared/logging/context.ts`)

```ts
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export interface RequestContext {
  requestId: string;
  userId?: string;
}

const als = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return als.run(ctx, fn);
}
export function getContext(): RequestContext | undefined {
  return als.getStore();
}
export function newRequestId(): string {
  return `req_${randomUUID()}`;
}
```

## Step 4 — Logger (`src/shared/logging/logger.ts`)

```ts
import pino from 'pino';
import { env } from '../../config/env';
import { getContext } from './context';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : 'info',
  redact: ['req.headers.authorization', 'req.headers.dpop'], // never log secrets
  mixin() {
    const ctx = getContext();
    return { requestId: ctx?.requestId, userId: ctx?.userId };
  },
});
```

Every log line now automatically carries `requestId` and `userId`.

## Step 5 — The middlewares that use them (`src/shared/http/`)

`context.middleware.ts` — establishes the per-request context + response header:

```ts
import { RequestHandler } from 'express';
import { newRequestId, runWithContext } from '../logging/context';

export const requestContext: RequestHandler = (req, res, next) => {
  const requestId = (req.header('x-request-id') ?? newRequestId()).slice(0, 200);
  res.setHeader('x-request-id', requestId);
  runWithContext({ requestId }, () => next());
};
```

`response.ts` — the success/error envelope helpers:

```ts
import { Response } from 'express';
import { getContext } from '../logging/context';

export function ok(res: Response, data: unknown, status = 200): void {
  res.status(status).json({ data, meta: { requestId: getContext()?.requestId } });
}
```

`error.middleware.ts` — the **single centralized error handler**:

```ts
import { ErrorRequestHandler } from 'express';
import { AppError } from '../errors/app-error';
import { ErrorCode, STATUS_FOR } from '../errors/error-codes';
import { logger } from '../logging/logger';
import { getContext } from '../logging/context';

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const requestId = getContext()?.requestId;

  if (err instanceof AppError) {
    logger.warn({ err, code: err.code }, 'handled_error');
    return res.status(STATUS_FOR[err.code]).json({
      error: { code: err.code, message: err.message, details: err.details, requestId },
    });
  }

  logger.error({ err }, 'unhandled_error'); // full detail to logs only
  return res.status(500).json({
    error: { code: ErrorCode.INTERNAL_ERROR, message: 'Internal server error', requestId },
  });
};
```

## Step 6 — Wire them into `app.ts`

Order matters: context first, routes in the middle, error handler last.

```ts
import express, { Express } from 'express';
import pinoHttp from 'pino-http';
import { logger } from './shared/logging/logger';
import { requestContext } from './shared/http/context.middleware';
import { errorHandler } from './shared/http/error.middleware';
import { ok } from './shared/http/response';

export function createApp(): Express {
  const app = express();

  app.use(requestContext);
  app.use(pinoHttp({ logger })); // logs method, path, status, responseTime
  app.use(express.json());

  app.get('/health', (_req, res) => ok(res, { status: 'ok' }));

  // ... feature routers mounted here in later lessons ...

  app.use(errorHandler); // MUST be last
  return app;
}
```

> `pino-http` gives you `responseTime` for free, satisfying the "response time" log
> requirement. Combined with the context mixin you now log `requestId`, `userId`,
> `method`, `path`, `statusCode`, `responseTime`.

---

## Checkpoint

- [ ] Booting with a bad env var (e.g. `PORT=abc`) exits with a clear message.
- [ ] `GET /health` returns `{"data":{"status":"ok"},"meta":{"requestId":"req_..."}}`.
- [ ] The response has an `x-request-id` header.
- [ ] Throwing `new NotFoundError()` from a test route yields
      `{"error":{"code":"NOT_FOUND",...}}` with status 404.

---

## Interview talking points

- "One error envelope, one enum of codes, mapped to HTTP in a single handler — the
  domain throws pure typed errors and never knows about status codes."
- "`AsyncLocalStorage` carries a request id through every layer, so logs correlate
  without threading the id through function signatures."
- "Env is validated with Zod at startup; a bad config fails fast and loudly."

Next: [Lesson 03 — Database with Prisma](03-database-with-prisma.md).
