# START HERE — Build This Backend Yourself

This is a **hands-on tutorial**. You will build the whole system with your own
hands, understanding every layer, so you can explain it in an interview. Nothing
here builds the project *for* you — each lesson tells you what to type, then
explains *why* it works.

## Two tracks in this repo

- **`docs/guide/`** — the **tutorial** (the "how"). Follow it in order, lesson by
  lesson. Each lesson = concepts → exact commands → code you write → a checkpoint
  you can run → interview talking points.
- **`docs/reference/`** — **lookup material** (the "what/why"). The full
  requirements checklist, data model, API spec, and threat model. Open these when
  a lesson says "see reference" or when you want the complete picture.

## What you're building (one paragraph)

A secure REST backend in TypeScript using Domain-Driven Design. It has two
business modules — an **AI chat** module (mocked OpenAI, with free + paid message
quotas) and a **subscriptions** module (bundles, billing simulation) — sitting on
a shared spine of **authentication, authorization, and security middleware**. The
whole thing is layered so the business rules don't know or care that HTTP, a
database, or an auth provider even exist. That decoupling is the point of DDD, and
it's what the assessment is really testing.

## The lessons (follow in order)

| # | Lesson | You'll learn / build |
|---|--------|----------------------|
| 00 | [Mental model & DDD](guide/00-mental-model-and-ddd.md) | DDD + Clean Architecture concepts, the vocabulary, the dependency rule |
| 01 | [Initialize the project](guide/01-initialize-the-project.md) | Node + TypeScript strict, ESLint/Prettier, folders, first server |
| 02 | [Config, errors, logging](guide/02-foundation-config-errors-logging.md) | Validated env, typed errors, response envelope, structured logs |
| 03 | [Database with Prisma](guide/03-database-with-prisma.md) | Postgres in Docker, schema, migrations, the ORM-vs-domain split |
| 04 | [The domain layer](guide/04-the-domain-layer.md) | **Entities, value objects, domain services, policies — the DDD heart** |
| 05 | [Ports & adapters](guide/05-ports-and-adapters.md) | Repository interfaces, Prisma implementations, wiring (DI) |
| 06 | [Auth & security](guide/06-authentication-and-security.md) | External OAuth/OIDC, token verify, DPoP, RBAC at 2 levels |
| 07 | [HTTP hardening](guide/07-http-hardening-and-validation.md) | Helmet, CORS, limits, timeouts, rate limits, schema validation |
| 08 | [Chat module](guide/08-chat-module.md) | Mock OpenAI + the atomic, concurrency-safe quota deduction |
| 09 | [Subscription module](guide/09-subscription-module.md) | Lifecycle, billing cron, payment simulation, cancellation |
| 10 | [Observability](guide/10-observability.md) | Health check + metrics endpoints |
| 11 | [Testing](guide/11-testing.md) | Unit + integration, mocking auth (not bypassing), concurrency test |
| 12 | [README, CI & submit](guide/12-readme-ci-and-submit.md) | Final docs, CI, submission checklist |

## How to work through a lesson

1. Read the **Concepts** section first — don't skip it; that's your interview prep.
2. Run the commands and write the code yourself (type it, don't paste blindly —
   you'll remember it far better).
3. Hit the **Checkpoint** and confirm it works before moving on.
4. Skim the **Interview talking points** and say the answers out loud.

## The stack you'll use (decided for you, swap if you like)

TypeScript · NestJS **or** Express (the guide shows Express so nothing is hidden by
framework magic — DDD concepts stay visible) · PostgreSQL + Prisma · an external
IdP (Auth0 or Keycloak) · DPoP for proof-of-possession · Jest for tests.

> Why Express in the tutorial? So you *see* every wire you connect. NestJS would
> do a lot behind decorators — great for production, worse for learning. Lesson 00
> explains how the same DDD structure maps onto NestJS if you'd rather use it.

## Before you start

- [ ] Read `docs/reference/requirements.md` once, end to end, so you know the
      finish line.
- [ ] Have Node 20+, Docker, and a code editor ready.
- [ ] Create the public GitHub repo **named with your full name** (submission rule).

Now open [Lesson 00](guide/00-mental-model-and-ddd.md).
