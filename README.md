# GGI Backend Test: Sharjeel Baig

Secure, production-grade REST backend in TypeScript: an AI chat module with
free/subscription quota metering, and a subscription bundle module with billing
simulation — built with Domain-Driven Design on PostgreSQL.

- **Module 1 — AI Chat.** Secured endpoint, mocked OpenAI response with simulated
  latency, persists question/answer/token usage/request metadata. Three free
  messages per calendar month, then a valid subscription bundle is required.
- **Module 2 — Subscriptions.** Basic/Pro/Enterprise bundles, monthly or yearly
  billing, auto-renew, simulated payment failures, and cancellation that
  preserves every historical record.
- **Cross-cutting.** External OAuth2/OIDC authentication, DPoP
  proof-of-possession, RBAC enforced at both controller and domain level, the
  full security middleware stack, and structured observability.

```bash
npm install && docker compose up -d
npx prisma migrate deploy && npm run seed
npm test
```

Full setup and a runnable authenticated `curl` demo are in [§4](#4-setup).

---

## 1. Architecture

**Clean Architecture / DDD, with dependencies pointing strictly inward.** The
domain layer is pure TypeScript — it imports no framework, no ORM, no SDK. That
is the assessment's "business logic must not depend on framework or transport
layers", enforced structurally rather than asserted.

Each business module is split into the layers the brief names, so the directory
tree _is_ the architecture:

```
src/modules/<chat|subscriptions>/
  domain/            # pure TypeScript — no express, no prisma, no SDKs
    entities/        # identity + invariants (Subscription, ChatInteraction)
    services/        # logic spanning entities (QuotaService)
    policies/        # authorization rules expressed in domain terms
    repositories/    # PORTS: interfaces the domain declares
  application/       # use cases orchestrating the domain
  repositories/      # ADAPTERS: Prisma implementations of those ports
  controllers/       # Express routers + request/response DTOs
  infrastructure/    # non-repository adapters (mock OpenAI, mock payments)
```

### Why `repositories/` appears twice

`domain/repositories/` holds the **interface**; `<module>/repositories/` holds
the **Prisma implementation**. Both sides depend on the abstraction and neither
depends on the other — dependency inversion made physical, visible in the tree.

The rule is verifiable, not just claimed:

```bash
grep -rl "@prisma/client" src/
# only ever hits <module>/repositories/* and shared/db/prisma.ts
```

Nothing under any `domain/` directory imports Express or Prisma.

### Key decisions

| Decision                                      | Rationale                                                                                                                                                                                                                                                                         |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Express over NestJS**                       | Every wire is explicit. Nest's DI and decorators would hide the layering the brief is grading; here the composition root is one greppable file. The domain and application layers are framework-agnostic either way, so the port to Nest would touch only controllers and wiring. |
| **PostgreSQL, not a document store**          | Chosen specifically for row-level locking. The atomic quota deduction (§3) depends on `SELECT … FOR UPDATE SKIP LOCKED`; without it the concurrency requirement cannot be met correctly.                                                                                          |
| **Prisma models ≠ domain entities**           | Repositories map between them. A column rename touches one mapper instead of rippling into business rules, and unit tests build entities directly with no ORM import.                                                                                                             |
| **Hand-rolled composition root**              | One file news up every adapter and injects it into use cases. Tests build the same shape with in-memory fakes and no database.                                                                                                                                                    |
| **Three free messages tracked by period key** | `MonthlyFreeUsage` is keyed `(userId, "YYYY-MM")`. A new month is simply a new row starting at zero, so the monthly reset is automatic and needs no scheduled job to be correct.                                                                                                  |

### Request flow

```
HTTP → context+logging → helmet/CORS/size/content-type/timeout
     → rate limit → authenticate (JWT + DPoP) → controller
     → use case → domain entities + policies
     → repository port → Prisma adapter → PostgreSQL
```

Middleware order is a security property, not a style choice: context and logging
first so everything downstream is traceable, edge protections before any parsing,
authentication before any feature router, and the error handler last so every
throw lands in one place.

---

## 2. Security model

The backend is a **resource server**. It never handles passwords and never issues
tokens — it only verifies them. There is no custom authentication anywhere, which
the brief explicitly forbids.

> **Identity provider:** Auth0 is the deployment target, configured through
> `OIDC_ISSUER`, `OIDC_AUDIENCE` and `OIDC_JWKS_URI`. In the Auth0 tenant, enable
> a database connection for email/password and at least one social connection.
> Automated tests and the manual local demo use the included development IdP;
> production code never issues tokens.

### Token verification, on every request

1. Fetch and cache the provider's JWKS (rotation handled automatically).
2. Verify the signature.
3. Validate **issuer**, **audience**, and **expiry** with a 5-second skew allowance.
4. Map `sub` to a local user row, provisioning just-in-time on first login.
5. Read the role **from our database**, never from a token claim.

That last point matters: a misconfigured provider that emits `role: admin` cannot
escalate privilege here, and there is a test asserting exactly that.

### Possession is not enough

The brief requires more than a bearer token. This implements **DPoP (RFC 9449)**,
sender-constrained tokens:

- Every request carries a proof JWT signed by a key **only the client holds**.
- The proof names that exact method and URL (`htm`/`htu`), so it cannot be moved
  to another route.
- It carries a one-time `jti` within a 60-second freshness window, so a captured
  request cannot be replayed.
- Its `ath` claim is the SHA-256 hash of the access token, so the proof cannot be
  moved to a different token.
- The access token's `cnf.jkt` must equal the proof key's thumbprint, so a
  **stolen token paired with an attacker's own key is refused**.
- Proofs carrying private key material are rejected outright.

A stolen token is therefore useless without the client's private key, and a
captured request is useless the second time.

### Authorization, enforced twice

| Level      | Mechanism                                                      |
| ---------- | -------------------------------------------------------------- |
| Controller | `requireRole('admin')` guards admin surfaces                   |
| Domain     | `assertOwnerOrAdmin(actor, ownerId)` runs inside the use cases |

Because ownership is a **business rule**, it lives in the domain and executes no
matter how the request arrived. A mistake in the transport layer still cannot leak
another user's data.

### Threat model

| Threat                       | Control                                                                          |
| ---------------------------- | -------------------------------------------------------------------------------- |
| Stolen bearer token          | DPoP sender-constraining via `cnf.jkt` binding                                   |
| Replay of a captured request | one-time `jti` store + 60s timestamp window                                      |
| Privilege escalation         | roles read from our database, not the token; domain policy checks                |
| Mass assignment              | zod `.strict()` rejects unknown keys; owner taken from the actor, never the body |
| XSS via stored question      | `sanitize-html` strips all tags on input; JSON-only responses; helmet CSP        |
| SQL injection                | Prisma parameterisation; the one raw query uses `Prisma.sql` tagged templates    |
| Brute force / abuse          | per-user and per-IP rate limits, tightest on auth                                |
| Oversized payload DoS        | body size cap → `413`, plus a global request timeout                             |
| Cross-origin abuse           | strict CORS allowlist from `CORS_ORIGINS`                                        |
| Info leak via errors         | centralised handler returns typed codes; stack traces go to logs only            |
| Credential leak via logs     | `authorization` and `dpop` headers redacted at the logger                        |

### Rate limiting

Keyed per-user once authenticated and per-IP before that, so a limit follows the
user across addresses. IPv6 keys are normalised to a /64 subnet, otherwise a
client with a v6 prefix could mint effectively unlimited keys.

| Surface         | Limit     |
| --------------- | --------- |
| Auth            | 10 / min  |
| Chat            | 20 / min  |
| Subscriptions   | 30 / min  |
| Global (`/api`) | 100 / min |

---

## 3. The hard part: atomic quota deduction

If a user with one message left fires ten requests simultaneously, **exactly one**
must succeed. Application-level "read, decide, write" cannot guarantee that, so
quota selection/debit, interaction persistence, and ledger persistence are a
single transaction that leans on the database.

**Free allowance** — one statement, evaluated atomically by Postgres:

```sql
INSERT INTO "MonthlyFreeUsage" (id, "userId", period, "usedCount")
VALUES (gen_random_uuid(), $1, $2, 1)
ON CONFLICT ("userId", period)
DO UPDATE SET "usedCount" = "MonthlyFreeUsage"."usedCount" + 1
WHERE "MonthlyFreeUsage"."usedCount" < 3
RETURNING "usedCount"
```

When the row is already at the limit the update matches nothing and `RETURNING`
yields no rows, so the request falls through to subscriptions. Two concurrent
third-and-fourth messages cannot both win.

**Subscriptions** — a row lock on the chosen bundle:

```sql
SELECT id, "remainingMessages" FROM "Subscription"
WHERE "userId" = $1 AND status IN ('active','cancelled')
  AND "endDate" > now()
  AND ("remainingMessages" IS NULL OR "remainingMessages" > 0)
ORDER BY "startDate" DESC, "renewalDate" DESC, "createdAt" DESC
FOR UPDATE SKIP LOCKED
LIMIT 1
```

`SKIP LOCKED` means a parallel request moves to the next candidate rather than
queueing behind us, and the follow-up `UPDATE … WHERE "remainingMessages" > 0` is
a final backstop against underflow.

Two further design points:

- **Generate outside the transaction.** Simulated model latency never holds a
  database lock. Requests that lose the quota race discard their generated mock
  completion and return `402`; no unpaid response is returned.
- **Commit all state together.** The selected quota source is debited and both
  `ChatInteraction` and `QuotaLedger` are inserted before the same commit. A
  failed insert rolls the debit back; an integration test forces that failure
  and proves no quota is burned.
- **Decision and persistence remain separate concerns.** Pure domain objects
  express the rules; the Prisma adapter owns SQL, locking, and the unit of work.

---

## 4. Setup

### Prerequisites

Node.js 20+ and Docker with compose. Auth0 is needed only for a real deployment;
the included local IdP makes the complete authenticated flow reproducible for a
grader without any external account.

### Steps

```bash
# 1. Install
npm install

# 2. Configure — fill DATABASE_URL, OIDC_*, CORS_ORIGINS
cp .env.example .env

# 3. Start PostgreSQL
docker compose up -d

# 4. Apply migrations and seed two known users
npx prisma migrate deploy
npm run seed

# 5. Run
npm run dev                # http://localhost:3000

# 6. Verify
npm test                   # unit + integration (needs Postgres running)
npm run test:unit          # domain + use cases only, no database
npm run format:check
npm run lint && npm run typecheck && npm run build
npm audit --audit-level=high
```

### Environment variables

| Variable               | Purpose                                            |
| ---------------------- | -------------------------------------------------- |
| `DATABASE_URL`         | PostgreSQL connection string                       |
| `OIDC_ISSUER`          | e.g. `https://<tenant>.auth0.com/`                 |
| `OIDC_AUDIENCE`        | API identifier registered with the provider        |
| `OIDC_JWKS_URI`        | Provider's JWKS endpoint                           |
| `CORS_ORIGINS`         | Comma-separated origin allowlist                   |
| `REQUEST_TIMEOUT_MS`   | Global request budget (default 10000)              |
| `MAX_BODY_BYTES`       | Request body size cap (default 100000)             |
| `PAYMENT_FAILURE_RATE` | Billing simulation failure rate, 0–1 (default 0.2) |

Configuration is validated with zod at startup, so a bad value fails immediately
and loudly rather than subtly on the first request.

### Fully local authenticated demo (no frontend and no Auth0 account)

Open three terminals after installing, starting PostgreSQL, migrating, and
seeding as above:

```bash
# terminal 1 — local issuer + JWKS + token/proof minting
npm run dev:idp

# terminal 2 — API pointed at that local issuer
npm run dev:local

# terminal 3 — mint a one-use token/proof and execute the printed curl
eval "$(npm run --silent token -- POST http://localhost:3000/api/v1/chat)"
```

The last command returns `201`/`200` data from the protected API (depending on
the route). `scripts/dev-idp.ts` binds only to `127.0.0.1`, labels itself
development-only, publishes a real JWKS, signs an access token containing
`cnf.jkt`, and signs a matching one-use DPoP proof containing `ath`. The
production verifier and every security middleware still run—nothing is bypassed.

For the admin metrics route, seed the known admin and mint for its provider
subject:

```bash
eval "$(npm run --silent token -- GET http://localhost:3000/api/v1/metrics 'dev|admin')"
```

### Auth0 deployment

Create an Auth0 API whose identifier matches `OIDC_AUDIENCE`, use RS256, enable
DPoP sender-constraining for the API and application, then put the tenant issuer
and JWKS URL in `.env`. `npm run dev` loads and validates `.env` before boot.
No Auth0 client secret belongs in this repository.

---

## 5. API

Base path `/api/v1`. **Every route requires authentication.** `GET /health` is the
sole exception: it is a liveness probe that returns only up/down, with no business
data, so it is not a bypassable data endpoint.

| Method  | Route                              | Access                              |
| ------- | ---------------------------------- | ----------------------------------- |
| `POST`  | `/api/v1/chat`                     | owner                               |
| `GET`   | `/api/v1/chat/history`             | owner (admin may pass `?userId=`)   |
| `POST`  | `/api/v1/subscriptions`            | owner                               |
| `GET`   | `/api/v1/subscriptions`            | owner (admin may pass `?userId=`)   |
| `GET`   | `/api/v1/subscriptions/:id`        | owner or admin                      |
| `PATCH` | `/api/v1/subscriptions/:id`        | owner — only `autoRenew` is mutable |
| `POST`  | `/api/v1/subscriptions/:id/cancel` | owner                               |
| `GET`   | `/api/v1/metrics`                  | admin only                          |
| `GET`   | `/health`                          | public liveness probe               |

Success responses use a shared envelope carrying the correlating request id:

```json
{ "data": { "...": "..." }, "meta": { "requestId": "req_..." } }
```

Errors are typed and machine-readable:

```json
{ "error": { "code": "QUOTA_EXCEEDED", "message": "...", "requestId": "req_..." } }
```

| Status | Code                     | When                                              |
| ------ | ------------------------ | ------------------------------------------------- |
| 400    | `VALIDATION_ERROR`       | schema failure or an unknown field                |
| 401    | `UNAUTHENTICATED`        | missing/invalid token or DPoP proof               |
| 401    | `REPLAY_DETECTED`        | reused `jti` or a stale proof                     |
| 402    | `QUOTA_EXCEEDED`         | no free or subscription quota remains             |
| 403    | `FORBIDDEN`              | authenticated but not permitted                   |
| 404    | `NOT_FOUND`              | resource missing                                  |
| 413    | `PAYLOAD_TOO_LARGE`      | body over `MAX_BODY_BYTES`                        |
| 415    | `UNSUPPORTED_MEDIA_TYPE` | non-JSON content type on a write                  |
| 429    | `RATE_LIMITED`           | throttled                                         |
| 503    | `REQUEST_TIMEOUT`        | exceeded `REQUEST_TIMEOUT_MS`                     |
| 500    | `INTERNAL_ERROR`         | unhandled failure; details logged, never returned |

`src/shared/errors/error-codes.ts` is the single source of truth for this mapping.

```bash
curl -X POST http://localhost:3000/api/v1/chat \
  -H "Authorization: DPoP $TOKEN" \
  -H "DPoP: $PROOF" \
  -H "Content-Type: application/json" \
  -d '{"question":"Explain dependency inversion."}'
```

---

## 6. Observability

- **Structured JSON logs.** Every line carries `requestId`, `userId`, `method`,
  `path`, `statusCode` and `responseTime`. A request id flows through every layer
  via `AsyncLocalStorage`, so logs correlate without threading it through function
  signatures, and it is returned in both the `x-request-id` header and the
  response envelope.
- **Secrets redacted at the logger**, so `authorization` and `dpop` headers can
  never reach a log sink.
- **`GET /health`** reports process and database reachability.
- **`GET /api/v1/metrics`** (admin) reports user totals, active subscriptions by
  tier, messages today and overall, usage split by quota source, and the payment
  success rate.

---

## 7. Assumptions & interpretations

The brief leaves a few points open. Each was resolved deliberately:

- **"Deduct from the bundle with the latest remaining quota"** → the most recently
  activated bundle that still has quota (`ORDER BY "startDate" DESC`). The rule is
  centralised in one comparison in `QuotaService`, so a different reading is a
  one-line change.
- **"Free quota resets on the 1st of each month"** → implemented as a `YYYY-MM`
  period key rather than a scheduled job. A new month is a new row starting at
  zero, so the reset is automatic and correct even if no scheduler ever runs.
- **"Cancellation ends the current billing cycle"** → the cancelled bundle keeps
  serving until its `endDate` and is simply never renewed. It does not stop
  instantly. The brief lists "prevents future renewals" as a _separate_ bullet,
  which would be redundant under the immediate reading; and confiscating quota a
  user has already paid for would be the more surprising behaviour. Encoded as
  `status IN ('active','cancelled') AND "endDate" > now()` in
  `Subscription.isServable()` and mirrored in both repository queries.
- **`inactive` vs `cancelled` are distinct.** `inactive` means a payment failed and
  the bundle stops serving immediately; `cancelled` is the user's own choice and
  runs out the cycle. Neither ever deletes a row.
- **Billing runs on an interval timer** started from `server.ts`, not `app.ts`, so
  mounting the app in tests never spawns a background loop. A production deployment
  would move this to a real scheduler or an external cron.
- **The DPoP nonce store is in-process.** Correct for a single instance and needs
  no extra service to review. Behind a load balancer it would move to Redis or the
  `UsedNonce` table the schema already carries.

---

## 8. Testing

The auth provider is **mocked, never bypassed.** Tests stand up a local JWKS and
sign genuine tokens, so signature, issuer, audience, expiry and the DPoP proof are
all verified by the same code that runs in production. No test-only flag skips the
middleware. Because a proof commits to an absolute URL, the suite runs the app on
a real ephemeral port and signs proofs for that address.

```bash
npm test
# Test Suites: 7 passed, 7 total
# Tests:       56 passed, 56 total
```

**Unit** — quota decision logic, the free-allowance limit and period key, the
subscription lifecycle (renewal refills and advances, failed payment goes
inactive without refilling, cancellation keeps the paid cycle), and yearly
pricing. No database: use cases run against in-memory fakes implementing the same
ports.

**Integration** — the full stack over HTTP:

- Authentication: no token, a token without a proof, a token bound to another
  key, a proof carrying the wrong `ath`, and a replayed proof all fail closed.
- Quota: three free messages then `402`, fallthrough to a subscription with the
  bundle decrementing, and the interaction plus ledger row persisted.
- Authorization: cross-user history and cross-user cancellation both `403`; a
  plain user gets `403` on metrics, an admin `200`; a role claim in the token is
  ignored.
- Security middleware: helmet headers, CORS accept and reject, `415`, `413`,
  unknown-field `400`, HTML stripped from stored input, `429` on flood.
- **Concurrency:** ten parallel requests against a bundle with one message left
  yield **exactly one `200` and nine `402`s**, with the bundle landing on exactly
  zero. Ten parallel requests against a fresh free allowance yield exactly three
  successes. A forced chat-insert failure proves quota, interaction, and ledger
  all roll back together.

CI runs formatting, lint, typecheck, build, dependency audit and the full suite
against a real PostgreSQL service container on every push and pull request.

---

## 9. Project layout

```
src/
  config/            # env loading + zod validation
  shared/
    domain/          # Actor, id, reusable policies
    errors/          # AppError hierarchy + code→status mapping
    http/            # context, envelope, error handler, hardening middleware
    logging/         # pino + AsyncLocalStorage request context
    security/        # JWT verification, DPoP, nonce store, RBAC
    validation/      # zod body validation
    db/              # the single Prisma client
  modules/           # chat, subscriptions, users
  observability/     # health, metrics, billing scheduler
  composition-root.ts
  app.ts             # returns the app; does not listen
  server.ts          # listens, starts the billing timer
prisma/              # schema + committed migrations
test/ { unit, integration, helpers, fakes }
scripts/             # seed + reproducible local IdP/DPoP demo
```

`createApp()` returns the app rather than listening, so integration tests mount it
in-process and CI needs no ports.

---

The assessment brief is committed at [`GGI-BACKEND-TEST.pdf`](GGI-BACKEND-TEST.pdf).
