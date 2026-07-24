# GGI Backend Test: Sharjeel Baig

> Secure, production-grade backend: AI chat with quota/subscription billing, built
> with TypeScript, REST, Domain-Driven Design, and PostgreSQL.

---

## 1. Overview

- **Module 1 — AI Chat:** secured endpoint, mocked OpenAI response, persists
  question/answer/tokens/metadata, enforces free (3/month) then subscription quota.
- **Module 2 — Subscriptions:** Basic/Pro/Enterprise bundles, monthly/yearly
  billing, auto-renew, simulated payments, cancellation that preserves history.
- **Cross-cutting:** external OAuth2/OIDC auth, DPoP proof-of-possession, RBAC at
  controller + domain level, full security middleware, structured observability.

## 2. Architecture decisions

- **Clean Architecture / DDD** with strict inward-pointing dependencies. Domain
  layer is pure TypeScript (no framework imports).
- **Express** (tutorial default, keeps DDD wiring visible) — swappable for NestJS.
  Repositories are domain **interfaces** with Prisma **adapters** —
  business logic never imports Prisma or NestJS.
- **PostgreSQL + Prisma** with migrations. Domain entities kept separate from
  Prisma models; the schema lives in [`prisma/schema.prisma`](prisma/schema.prisma).
- Independent modules: `chat/` and `subscriptions/` (plus a supporting `users/`).

Each module is split into the layers the assessment names, so the tree _is_ the
architecture:

```
src/modules/<module>/
  domain/            # pure TypeScript — no express, no prisma, no SDKs
    entities/        # identity + invariants (Subscription, ChatInteraction)
    services/        # logic spanning entities (QuotaService)
    policies/        # authorization rules in domain terms
    repositories/    # PORTS: interfaces the domain declares
  application/       # use cases orchestrating the domain
  repositories/      # ADAPTERS: Prisma implementations of the ports
  controllers/       # Express routers/controllers + DTOs
  infrastructure/    # non-repository adapters (mock OpenAI, mock payments)
```

`domain/repositories/` holds the interface and `repositories/` holds the Prisma
class: both sides depend on the abstraction, which is dependency inversion made
physical. **Business logic never depends on framework or transport** —
`grep -rl "@prisma/client" src/` only ever hits `repositories/` files and
`shared/db/prisma.ts`, and nothing under `domain/` imports Express.

- <!-- TODO: note any deviation you made from the docs -->

## 3. Security model

External IdP (**Auth0**/**Keycloak** — <!-- TODO: which one you used -->); the
backend is a **resource server** that only verifies tokens. Highlights:

- Server-side JWT verification via JWKS: signature + **issuer/audience/expiry**.
- **Possession is not enough:** DPoP (RFC 9449) sender-constrained tokens. Every
  request carries a fresh proof signed by a client-held key, naming that exact
  method and URL, with a one-time `jti` and a 60-second freshness window. The
  token's `cnf.jkt` must match the proof key's thumbprint, so a stolen token
  paired with an attacker's own key is refused.
- **RBAC enforced twice:** a `requireRole` guard at the controller **and** an
  ownership policy inside the domain. Roles are read from our DB, not the token.
- Middleware: helmet headers, restricted CORS, body-size limits, content-type
  validation, global request timeout.
- Rate limiting per-IP and per-user, tighter on auth than chat/subscriptions.
- Input: schema validation, **reject unknown fields** (anti mass-assignment),
  XSS sanitization, Prisma parameterization (anti SQLi).

### Threat model

| Threat                       | Control                                                          |
| ---------------------------- | ---------------------------------------------------------------- |
| Stolen bearer token          | sender-constrained (DPoP) proof-of-possession                    |
| Replay of a captured request | nonce (`jti`) store + timestamp window                           |
| XSS via stored question      | input sanitization + JSON-only responses                         |
| SQL injection                | Prisma parameterization; raw SQL only via `Prisma.sql` templates |
| Mass assignment              | zod `.strict()` schemas, explicit field mapping                  |
| Privilege escalation         | roles read from our DB, not the token; domain policy checks      |
| Brute force / abuse          | per-IP + per-user rate limits, tighter on auth                   |
| Oversized payload DoS        | body size limit + global request timeout                         |
| Cross-origin abuse           | strict CORS allowlist                                            |
| Info leak via errors         | centralized handler returns typed codes, never stack traces      |

## 4. Setup instructions

### Prerequisites

- Node.js 20+, Docker + docker-compose, and an OIDC provider (Auth0 or Keycloak).
  The backend is provider-agnostic — it only needs an issuer, an audience and a
  JWKS URL.

### Steps

```bash
# 1. Install
npm install

# 2. Configure
cp .env.example .env      # fill DATABASE_URL + OIDC_ISSUER/AUDIENCE/JWKS_URI + CORS_ORIGINS

# 3. Start infra (Postgres)
docker compose up -d

# 4. Migrate + seed
npx prisma migrate deploy
npm run seed

# 5. Run
npm run dev               # http://localhost:3000

# 6. Test
npm test                  # unit + integration (needs Postgres running)
npm run test:unit         # domain + use cases only, no database
npm run lint && npm run typecheck

# 7. Call a protected route by hand
npm run token -- POST http://localhost:3000/api/v1/chat
```

`npm run token` prints a token and a matching DPoP proof, because a proof is
single-use and bound to one method and URL — awkward to craft by hand.

### Environment variables

| var                    | purpose                               |
| ---------------------- | ------------------------------------- |
| `DATABASE_URL`         | Postgres connection string            |
| `OIDC_ISSUER`          | e.g. `https://<tenant>.auth0.com/`    |
| `OIDC_AUDIENCE`        | API identifier                        |
| `OIDC_JWKS_URI`        | JWKS endpoint                         |
| `CORS_ORIGINS`         | comma-separated allowlist             |
| `REQUEST_TIMEOUT_MS`   | global request timeout                |
| `MAX_BODY_BYTES`       | request body size limit               |
| `PAYMENT_FAILURE_RATE` | billing simulation (test determinism) |

## 5. API

Base path `/api/v1`. **All** routes require authentication; `GET /health` is the
only exception (liveness probe, returns up/down only).

| Method | Route                              | Access                            |
| ------ | ---------------------------------- | --------------------------------- |
| POST   | `/api/v1/chat`                     | owner                             |
| GET    | `/api/v1/chat/history`             | owner (admin may pass `?userId=`) |
| POST   | `/api/v1/subscriptions`            | owner                             |
| GET    | `/api/v1/subscriptions`            | owner (admin may pass `?userId=`) |
| GET    | `/api/v1/subscriptions/:id`        | owner or admin                    |
| PATCH  | `/api/v1/subscriptions/:id`        | owner (only `autoRenew` mutable)  |
| POST   | `/api/v1/subscriptions/:id/cancel` | owner                             |
| GET    | `/api/v1/admin/metrics`            | admin                             |
| GET    | `/health`                          | public (liveness)                 |

Errors use a typed envelope: `{"error":{"code":"QUOTA_EXCEEDED","message":"...","requestId":"..."}}`.
The `ErrorCode` enum and its HTTP status mapping are in
[`src/shared/errors/error-codes.ts`](src/shared/errors/error-codes.ts).

```bash
curl -X POST http://localhost:3000/api/v1/chat \
  -H "Authorization: DPoP $ACCESS_TOKEN" -H "DPoP: $DPOP_PROOF" \
  -H "Content-Type: application/json" -d '{"question":"hello"}'
```

## 6. Assumptions & interpretations

- **"Deduct from the bundle with the latest remaining quota"** → the most recently
  activated active bundle that still has quota (`ORDER BY start_date DESC ...`).
- **Free-quota monthly reset** is implemented via a `YYYY-MM` period key (reset is
  automatic on the 1st); an optional cron handles cleanup.
- **"Cancellation ends the current billing cycle"** → the cancelled bundle keeps
  serving until its `endDate` and is simply never renewed; it does not stop
  instantly. Cancelling therefore turns the current cycle into the last one rather
  than confiscating quota the user already paid for, which is also why the spec
  lists "prevents future renewals" as a separate bullet. Encoded as
  `status IN ('active','cancelled') AND end_date > now()` in
  `Subscription.isServable()` and in both repository queries. Historical rows
  (interactions, quota ledger, payment attempts) are never deleted.
- **`inactive` vs `cancelled`** are distinct: `inactive` means a payment failed and
  the bundle stops serving immediately; `cancelled` is the user's own choice and
  runs out the cycle.
- <!-- TODO: list any other assumptions you make -->

## 7. Testing notes

The auth provider is **mocked, not bypassed**. Tests stand up a local JWKS and
sign genuine tokens, so signature, issuer, audience, expiry and the DPoP proof
are verified by the same code that runs in production — no test-only flag skips
the middleware. Because a proof commits to an absolute URL, the suite runs the
app on a real ephemeral port and signs for that address.

**54 tests**, unit and integration. The headline one fires ten concurrent chat
requests at a bundle with one message left and asserts exactly one `200`, nine
`402`s, and a bundle that lands on exactly zero. A second race asserts that ten
parallel requests against a fresh free allowance yield exactly three successes.

```bash
npm test
# Test Suites: 7 passed, 7 total
# Tests:       54 passed, 54 total
```

## 8. Project status checklist

The assessment brief is committed at [`GGI-BACKEND-TEST.pdf`](GGI-BACKEND-TEST.pdf).
Submit only when the repo is public and named with your full name.
