# GGI Backend Test — <!-- TODO: Your Full Name -->

> Secure, production-grade backend: AI chat with quota/subscription billing, built
> with TypeScript, REST, Domain-Driven Design, and PostgreSQL.
>
> **This README is a submission requirement** — it must explain architecture
> decisions, the security model, and setup instructions. Sections are pre-filled
> from `docs/`; replace the `TODO` markers as you build.

**How to build this yourself:** open [`docs/START-HERE.md`](docs/START-HERE.md) and
follow the step-by-step tutorial in [`docs/guide/`](docs/guide/) lesson by lesson.
Reference material (requirements, data model, API, threat model) is in
[`docs/reference/`](docs/reference/).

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
  layer is pure TypeScript (no framework imports). See
  [`docs/guide/00-mental-model-and-ddd.md`](docs/guide/00-mental-model-and-ddd.md).
- **Express** (tutorial default, keeps DDD wiring visible) — swappable for NestJS.
  Repositories are domain **interfaces** with Prisma **adapters** —
  business logic never imports Prisma or NestJS.
- **PostgreSQL + Prisma** with migrations. Domain entities kept separate from
  Prisma models. See [`docs/reference/data-model.md`](docs/reference/data-model.md).
- Independent modules: `chat/` and `subscriptions/` (plus a supporting `users/`).

Each module is split into the layers the assessment names, so the tree *is* the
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
- **Possession is not enough:** DPoP sender-constrained tokens + nonce/timestamp
  replay protection (or HMAC request signing — <!-- TODO: which you shipped -->).
- **RBAC enforced twice:** a `requireRole` guard at the controller **and** an
  ownership policy inside the domain. Roles are read from our DB, not the token.
- Middleware: helmet headers, restricted CORS, body-size limits, content-type
  validation, global request timeout.
- Rate limiting per-IP and per-user, tighter on auth than chat/subscriptions.
- Input: schema validation, **reject unknown fields** (anti mass-assignment),
  XSS sanitization, Prisma parameterization (anti SQLi).

Full threat table: [`docs/reference/security-model.md`](docs/reference/security-model.md).

## 4. Setup instructions

> <!-- TODO: verify these commands once the project is scaffolded -->

### Prerequisites
- Node.js 20 LTS, Docker + docker-compose, an Auth0 (or Keycloak) tenant.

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
npm test                  # unit + integration (needs Postgres)
npm run lint && npm run typecheck
```

### Environment variables
| var | purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `OIDC_ISSUER` | e.g. `https://<tenant>.auth0.com/` |
| `OIDC_AUDIENCE` | API identifier |
| `OIDC_JWKS_URI` | JWKS endpoint |
| `CORS_ORIGINS` | comma-separated allowlist |
| `REQUEST_TIMEOUT_MS` | global request timeout |
| `MAX_BODY_BYTES` | request body size limit |
| `PAYMENT_FAILURE_RATE` | billing simulation (test determinism) |

## 5. API

Base path `/api/v1`, all routes authenticated. Full reference:
[`docs/reference/api-reference.md`](docs/reference/api-reference.md).

```bash
curl -X POST http://localhost:3000/api/v1/chat \
  -H "Authorization: DPoP $ACCESS_TOKEN" -H "DPoP: $DPOP_PROOF" \
  -H "Content-Type: application/json" -d '{"question":"hello"}'
```

## 6. Assumptions & interpretations

- **"Deduct from the bundle with the latest remaining quota"** → the most recently
  activated active bundle that still has quota (`ORDER BY start_date DESC ...`).
  See [`docs/guide/08-chat-module.md`](docs/guide/08-chat-module.md).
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

The auth provider is **mocked, not bypassed**: tests run a local JWKS and sign
real tokens/DPoP proofs, so the full verification path executes. See
[`docs/guide/11-testing.md`](docs/guide/11-testing.md).

## 8. Project status checklist

Track against [`docs/reference/requirements.md`](docs/reference/requirements.md). Submit only
when every box there is ticked, the repo is public and named with your full name,
and the assessment PDF is committed — it is in the repo root as
[`GGI-BACKEND-TEST.pdf`](GGI-BACKEND-TEST.pdf).
