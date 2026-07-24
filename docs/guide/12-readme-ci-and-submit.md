# Lesson 12 — README, CI & Submission

**Goal:** finish the deliverable — a README that explains your decisions, a CI
pipeline that enforces quality, and the exact submission steps.

---

## Concepts

- The README is graded. It must explain **architecture decisions**, the **security
  model**, and **setup instructions** (all three are named in the PDF).
- CI proves the code lints, type-checks, and tests on every push — a strong signal
  of production-mindedness.

---

## Step 1 — Fill in the README

A root `README.md` template already exists in this repo. Replace every `TODO`:

- [ ] **Your full name** in the title.
- [ ] **Architecture decisions:** Clean Architecture/DDD, the layers, why business
      logic has no framework imports (link `docs/guide/00`, `04`, `05`).
- [ ] **Security model:** external OIDC, JWKS verification (iss/aud/exp), DPoP
      proof-of-possession + nonce/timestamp, RBAC at two levels, the full
      middleware stack. Include the threat table from
      [`docs/reference/security-model.md`](../reference/security-model.md).
- [ ] **Setup instructions:** prerequisites, `.env`, `docker compose up`,
      `prisma migrate deploy`, `npm run seed`, `npm run dev`, `npm test`.
- [ ] **Assumptions:** the "latest remaining quota" interpretation, the automatic
      free-quota monthly reset, and which proof-of-possession mechanism you shipped
      (DPoP or HMAC signing).
- [ ] **API quickstart:** a curl example.

Structure to aim for: Overview → Architecture → Security model → Setup → API →
Assumptions → Testing. Keep it skimmable with headers and tables.

## Step 2 — CI (`.github/workflows/ci.yml`)

```yaml
name: ci
on: [push, pull_request]
jobs:
  build:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16
        env: { POSTGRES_USER: ggi, POSTGRES_PASSWORD: ggi, POSTGRES_DB: ggi }
        ports: ['5432:5432']
        options: >-
          --health-cmd "pg_isready -U ggi" --health-interval 10s
          --health-timeout 5s --health-retries 5
    env:
      DATABASE_URL: postgresql://ggi:ggi@localhost:5432/ggi?schema=public
      OIDC_ISSUER: https://test-idp.local/
      OIDC_AUDIENCE: https://api.ggi.local
      OIDC_JWKS_URI: https://test-idp.local/.well-known/jwks.json
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm }
      - run: npm ci
      - run: npx prisma migrate deploy
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test
```

## Step 3 — Pre-commit hygiene (optional but nice)

```bash
npm install -D husky lint-staged
npx husky init
echo "npx lint-staged" > .husky/pre-commit
```

`package.json`:

```json
"lint-staged": { "*.ts": ["eslint --fix", "prettier --write"] }
```

## Step 4 — Final requirements sweep

Open [`docs/reference/requirements.md`](../reference/requirements.md) and confirm
**every** box is ticked. Pay special attention to the ones easy to miss:

- [ ] Free quota resets on the 1st (period-key design) — noted in README.
- [ ] Quota deduction atomic + concurrency-safe + transactional — concurrency test green.
- [ ] Multiple active bundles per user supported.
- [ ] Auth at controller **and** domain level.
- [ ] Possession-not-enough mechanism implemented and documented.
- [ ] Reject unknown fields / mass-assignment prevented.
- [ ] Structured logs with requestId + userId + responseTime.
- [ ] Health + metrics endpoints.
- [ ] Unit + integration tests, auth mocked not bypassed.
- [ ] ESLint + Prettier enforced (CI).

## Step 5 — Submit (from the PDF)

- [ ] Repo is **public** and **named with your full name**.
- [ ] The assessment PDF is committed to the repo
      (`git add "GGI - BACKEND TEST POSTURE.pdf"`).
- [ ] README complete.
- [ ] Push everything; verify a fresh clone runs with the README steps.
- [ ] **Reply to the assessment email with the repository link.**
- [ ] You're within the **48-hour** deadline.

## Step 6 — Rehearse the interview story (10 minutes)

Practice saying these out loud — they summarize the whole build:

1. **Architecture:** "Clean Architecture/DDD. Domain at the center with zero
   framework imports; use cases orchestrate; adapters at the edge. I can grep
   `domain/` for `express` and get nothing."
2. **Security:** "External OIDC, server-side JWKS verification of iss/aud/exp, DPoP
   so a stolen token is useless, RBAC enforced at controller and domain levels,
   plus the standard middleware — helmet, CORS allowlist, rate limits, size/timeout
   caps, strict schema validation."
3. **The hard part:** "Quota deduction is a single Postgres transaction with
   `SELECT ... FOR UPDATE SKIP LOCKED` and a guarded decrement; my test fires ten
   concurrent requests at a one-message bundle and exactly one wins."
4. **Testing:** "I mock the IdP with a local JWKS rather than bypassing auth, so the
   real verification path runs in tests."
5. **Trade-offs:** "For the timebox I kept the domain↔persistence mapping thin but
   preserved the seam; I simulated payments and OpenAI; I chose DPoP over HMAC
   signing because it's a standard."

---

## You're done

If every box in `docs/reference/requirements.md` is ticked, the concurrency test is
green, and the README tells the story above — submit with confidence.

Back to [START HERE](../START-HERE.md).
