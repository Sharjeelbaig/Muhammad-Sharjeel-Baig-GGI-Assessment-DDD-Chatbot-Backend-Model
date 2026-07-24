# Lesson 10 — Observability (health + metrics)

**Goal:** finish the observability requirements — a real health check and an
admin-only metrics endpoint — and confirm your structured logging is complete.

Short lesson; most logging was wired in Lesson 02.

---

## Concepts

- **Health = liveness/readiness**, cheap and dependency-aware. Orchestrators poll
  it; it returns only up/down, no business data (so it isn't a data leak).
- **Metrics = operational snapshot** of usage and subscriptions. The assessment
  asks for a "basic metrics endpoint (usage, subscriptions)"; it's admin-only
  because it exposes system-wide counts.
- **Logging is already structured** (Lesson 02): every line carries `requestId`,
  `userId`, `method`, `path`, `statusCode`, `responseTime`. Just verify secrets are
  redacted.

---

## Step 1 — Health endpoint (`src/observability/health.router.ts`)

```ts
import { Router } from 'express';
import { pingDb } from '../shared/db/prisma';

export function healthRouter(): Router {
  const r = Router();
  r.get('/health', async (_req, res) => {
    const db = await pingDb();
    res.status(db ? 200 : 503).json({
      data: { status: db ? 'ok' : 'degraded', checks: { db: db ? 'up' : 'down' } },
    });
  });
  return r;
}
```

Mount it **before** the `/api` auth guard so probes don't need a token:

```ts
app.use(healthRouter());        // public liveness
app.use('/api', authMiddleware(container.users));
```

> Note in your README that `/health` is intentionally unauthenticated but exposes
> only up/down — this is standard and not a "bypassable data endpoint".

## Step 2 — Metrics endpoint (`src/observability/metrics.router.ts`)

Admin-only. Reads aggregate counts. Keep the queries simple.

```ts
import { Router } from 'express';
import { requireRole } from '../shared/security/rbac';
import { ok } from '../shared/http/response';
import { prisma } from '../shared/db/prisma';

export function metricsRouter(): Router {
  const r = Router();

  r.get('/metrics', requireRole('admin'), async (_req, res, next) => {
    try {
      const startOfDay = new Date();
      startOfDay.setUTCHours(0, 0, 0, 0);

      const [users, activeSubs, byTier, messagesToday, payments] = await Promise.all([
        prisma.user.count(),
        prisma.subscription.count({ where: { status: 'active' } }),
        prisma.subscription.groupBy({ by: ['tier'], where: { status: 'active' }, _count: true }),
        prisma.chatInteraction.count({ where: { createdAt: { gte: startOfDay } } }),
        prisma.paymentAttempt.groupBy({ by: ['status'], _count: true }),
      ]);

      const success = payments.find((p) => p.status === 'success')?._count ?? 0;
      const failed = payments.find((p) => p.status === 'failed')?._count ?? 0;
      const total = success + failed;

      ok(res, {
        users: { total: users },
        subscriptions: {
          active: activeSubs,
          byTier: Object.fromEntries(byTier.map((t) => [t.tier, t._count])),
        },
        usage: { messagesToday },
        billing: { paymentSuccessRate: total ? Number((success / total).toFixed(2)) : null },
      });
    } catch (e) { next(e); }
  });

  return r;
}
```

Mount under the protected `/api/v1` (so it inherits auth + global limiter):

```ts
app.use('/api/v1', metricsRouter());
```

## Step 3 — Verify logging completeness

Make a request and confirm a completed-request log line contains all required
fields:

```json
{"level":"info","requestId":"req_...","userId":"...","method":"POST",
 "url":"/api/v1/chat","statusCode":200,"responseTime":812,"msg":"request completed"}
```

- `requestId` — from the context middleware.
- `userId` — set by the auth middleware.
- `responseTime` — from `pino-http`.
- Ensure `authorization` and `dpop` headers are **redacted** (Lesson 02 `redact`).

---

## Checkpoint

- [ ] `GET /health` works without a token and reports `db: up/down`.
- [ ] `GET /api/v1/metrics` as `admin` returns the counts; as `user` → `403`.
- [ ] A completed request logs `requestId`, `userId`, and `responseTime`.
- [ ] No token/proof material appears in any log line.

---

## Interview talking points

- "Health is unauthenticated but only returns up/down — safe for probes, not a data
  endpoint. Everything else requires auth."
- "Metrics is admin-only and reports usage + subscription counts via simple
  aggregate queries."
- "Every log line is JSON with a correlating request id and the user id, and
  secrets are redacted at the logger level."

Next: [Lesson 11 — Testing](11-testing.md).
