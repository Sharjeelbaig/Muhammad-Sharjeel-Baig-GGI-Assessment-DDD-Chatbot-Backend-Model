# Lesson 07 — HTTP Hardening & Input Validation

**Goal:** add the mandatory protections (headers, CORS, size limits, content-type,
timeout), tiered rate limiting, and schema validation that rejects unknown fields
and prevents mass assignment.

These are middleware — the outermost ring. None of it touches your domain.

---

## Concepts

- **Defense in depth at the edge.** Before a request reaches a controller it should
  already have passed: sane headers, an allowed origin, a size cap, a JSON
  content-type, and a timeout budget.
- **Reject, don't ignore, unknown fields.** Silently dropping extra fields hides
  bugs; rejecting them stops **mass-assignment** (a client can't sneak `role: admin`
  into a body).
- **Different limits per surface.** Auth endpoints are brute-force targets → tight.
  Chat is expensive → medium. Subscriptions → looser. Keyed per-user when
  authenticated, per-IP otherwise.

---

## Step 1 — Security headers, CORS, size limit (`app.ts`)

```ts
import helmet from 'helmet';
import cors from 'cors';
import { env } from './config/env';

const allowlist = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);

app.use(helmet()); // HSTS, X-Content-Type-Options, frameguard, CSP defaults, etc.
app.use(
  cors({
    origin(origin, cb) {
      if (!origin || allowlist.includes(origin)) return cb(null, true);
      return cb(new Error('Origin not allowed'));
    },
    credentials: false,
  }),
);
app.use(express.json({ limit: env.MAX_BODY_BYTES })); // request size limit
```

An oversized body makes `express.json` throw; your error handler maps it — add this
case to `error.middleware.ts`:

```ts
if (err?.type === 'entity.too.large') {
  return res.status(413).json({ error: { code: ErrorCode.PAYLOAD_TOO_LARGE, message: 'Body too large', requestId } });
}
```

## Step 2 — Content-type guard (`src/shared/http/content-type.middleware.ts`)

Reject writes that aren't JSON (blocks form-encoded smuggling, etc.):

```ts
import { RequestHandler } from 'express';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';

export const requireJson: RequestHandler = (req, _res, next) => {
  if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
    const ct = req.header('content-type') ?? '';
    if (!ct.includes('application/json')) {
      return next(new AppError(ErrorCode.UNSUPPORTED_MEDIA_TYPE, 'Expected application/json'));
    }
  }
  next();
};
```

## Step 3 — Global request timeout (`src/shared/http/timeout.middleware.ts`)

```ts
import { RequestHandler } from 'express';
import { env } from '../../config/env';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';

export const requestTimeout: RequestHandler = (req, res, next) => {
  const timer = setTimeout(() => {
    if (!res.headersSent) {
      next(new AppError(ErrorCode.REQUEST_TIMEOUT, 'Request timed out'));
    }
  }, env.REQUEST_TIMEOUT_MS);
  res.on('finish', () => clearTimeout(timer));
  res.on('close', () => clearTimeout(timer));
  next();
};
```

Mount these two after `express.json()`:

```ts
app.use(requireJson);
app.use(requestTimeout);
```

## Step 4 — Tiered rate limiting (`src/shared/http/rate-limit.ts`)

```ts
import rateLimit from 'express-rate-limit';
import { ErrorCode } from '../errors/error-codes';

const key = (req: { actor?: { id: string }; ip?: string }) =>
  req.actor ? `user:${req.actor.id}` : `ip:${req.ip}`; // per-user when authed, else per-IP

const make = (windowMs: number, max: number) =>
  rateLimit({
    windowMs,
    max,
    keyGenerator: key,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) =>
      res.status(429).json({ error: { code: ErrorCode.RATE_LIMITED, message: 'Too many requests' } }),
  });

export const authLimiter = make(60_000, 10);          // tight
export const chatLimiter = make(60_000, 20);          // medium
export const subscriptionLimiter = make(60_000, 30);  // looser
export const globalLimiter = make(60_000, 100);       // catch-all per IP
```

Apply per surface (in the routers, Lessons 08–10):

```ts
app.use('/api', globalLimiter);
chatRouter.post('/chat', chatLimiter, ...);
subscriptionRouter.use(subscriptionLimiter);
// auth-exchange/login proxy routes, if any, use authLimiter
```

> Because `key` prefers `req.actor.id`, the limit follows the *user* across IPs once
> authenticated — a per-user limit, exactly as required, with a per-IP fallback.

## Step 5 — Schema validation that rejects unknown fields (`src/shared/validation/validate.ts`)

Zod `.strict()` makes unknown keys an error — this is your anti-mass-assignment
control.

```ts
import { RequestHandler } from 'express';
import { ZodType } from 'zod';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';

export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return next(
        new AppError(ErrorCode.VALIDATION_ERROR, 'Invalid request body', {
          issues: result.error.issues.map((i) => ({ path: i.path, message: i.message })),
        }),
      );
    }
    req.body = result.data; // only whitelisted, typed fields survive
    next();
  };
}
```

Example DTO used in Lesson 08:

```ts
import { z } from 'zod';
export const AskQuestionDto = z
  .object({ question: z.string().min(1).max(4000) })
  .strict(); // <-- unknown/extra fields => 400, not silently dropped
export type AskQuestionDto = z.infer<typeof AskQuestionDto>;
```

## Step 6 — XSS sanitization & the mass-assignment discipline

- **Sanitize stored free text.** Before persisting `question`, strip HTML:

```ts
import sanitizeHtml from 'sanitize-html';
const clean = sanitizeHtml(dto.question, { allowedTags: [], allowedAttributes: {} });
```

  Combined with JSON-only responses (you never render HTML) and helmet's CSP,
  stored-XSS has no execution path.

- **Never spread a request body into an entity.** Construct entities from explicit,
  named fields only:

```ts
// ✅ explicit — safe
Subscription.create({ userId: actor.id, tier: Tier.of(dto.tier), billingCycle: dto.billingCycle, autoRenew: dto.autoRenew });

// ❌ never do this — mass assignment hole
new Subscription({ ...req.body, userId: actor.id });
```

- **SQL injection** is covered by Prisma's parameterized queries — you never build
  SQL by string concatenation.

## Step 7 — Middleware order in `app.ts` (final shape)

```
requestContext
pino-http
helmet
cors (allowlist)
express.json (size limit)
requireJson
requestTimeout
--- /health (public liveness) ---
globalLimiter + authMiddleware  (mounted on /api)
feature routers (per-surface limiters + validateBody + requireRole)
errorHandler (last)
```

Order is a security property: context and logging first, auth before features,
error handler last.

---

## Checkpoint

- [ ] Response includes helmet headers (e.g. `x-content-type-options: nosniff`).
- [ ] A disallowed `Origin` is rejected by CORS.
- [ ] A body over `MAX_BODY_BYTES` → `413`.
- [ ] `POST` with `Content-Type: text/plain` → `415`.
- [ ] A body with an unknown field → `400 VALIDATION_ERROR`.
- [ ] Hammering the chat route past its limit → `429 RATE_LIMITED`.

---

## Interview talking points

- "Unknown fields are rejected via Zod `.strict()`, which is also my
  mass-assignment defense — a client can't inject `role` or `remainingMessages`."
- "Rate limits are tiered per surface and keyed per-user once authenticated, per-IP
  before that; auth endpoints are the tightest."
- "Timeouts, body-size caps, content-type checks, CORS allowlist, and helmet
  headers all sit at the edge, before any business code runs."

Next: [Lesson 08 — Chat module](08-chat-module.md).
