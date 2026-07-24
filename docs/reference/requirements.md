# Requirements Checklist

Every requirement from the assessment PDF, restated as something you can tick off.
Use this as the acceptance checklist before submitting.

## 0. Global mandate

- [ ] TypeScript, REST, Domain-Driven Design, relational DB (PostgreSQL).
- [ ] Security-first, strict access control, robust domain modeling.
- [ ] **No open or bypassable endpoints** — every route is authenticated + authorized.

---

## Module 1 — AI Chat

### Functional
- [ ] Secured endpoint accepts a user question.
- [ ] Returns a **mocked** OpenAI response (no real OpenAI call).
- [ ] Persists for every interaction: user question, AI answer, token usage,
      request metadata (timestamp, user reference).

### Usage & Quota
- [ ] Track monthly usage **per user**.
- [ ] **3 free messages per calendar month** per user.
- [ ] After free quota is used, a **valid subscription bundle** is required.
- [ ] Support **multiple active bundles per user**. Tiers:
  - Basic: 10 responses
  - Pro: 100 responses
  - Enterprise: unlimited responses
- [ ] Deduct usage from the bundle with the **latest remaining quota**
      (see interpretation in `../guide/08-chat-module.md`).
- [ ] Free quota **auto-resets on the 1st of each month**.
- [ ] If no quota anywhere → **structured, typed error response**.

### Constraints
- [ ] Simulate OpenAI latency (mocked delay).
- [ ] Quota deduction is **atomic**, **safe under concurrency**, and uses **DB transactions**.

---

## Module 2 — Subscription Bundle

### Management — users can:
- [ ] Create bundles (Basic / Pro / Enterprise).
- [ ] Choose billing cycle: **monthly** or **yearly**.
- [ ] Enable / disable **auto-renew**.
- [ ] Each subscription stores: `maxMessages`, `price`, `startDate`, `endDate`,
      `renewalDate`, `active/inactive` status.

### Billing simulation
- [ ] Auto-renew subscriptions when auto-renew is enabled.
- [ ] Simulate payment processing with **random** failures.
- [ ] On payment failure → mark subscription **inactive**.
- [ ] Support cancellation:
  - [ ] Ends the current billing cycle.
  - [ ] Prevents future renewals.
  - [ ] **Preserves all historical usage data**.

---

## Authentication & Authorization

- [ ] Integrate an **external** auth provider (OAuth2 / OpenID Connect).
- [ ] Support email/password **and** at least one OAuth provider.
- [ ] **No custom auth implementation.**

### Token & access control
- [ ] All endpoints protected.
- [ ] Verify access tokens **server-side**.
- [ ] Validate **issuer, audience, expiry**.
- [ ] Access token possession alone is **not sufficient** → add one more mechanism:
      request signing / proof-of-possession / nonce+timestamp / session-bound checks.

### Authorization (RBAC)
- [ ] `user` role: access only their **own** chats and subscriptions.
- [ ] `admin` role: system-wide access + analytics.
- [ ] Authorization enforced at **both** the controller level **and** the domain-policy level.

---

## Security Requirements

### Mandatory protections
- [ ] Secure HTTP headers.
- [ ] Restricted CORS.
- [ ] Request size limits.
- [ ] Strict content-type validation.
- [ ] Global request timeout handling.

### Rate limiting
- [ ] Per-IP rate limiting.
- [ ] Per-user rate limiting.
- [ ] Different limits for auth vs chat vs subscription endpoints.

### Input validation & sanitization
- [ ] Schema-based request validation.
- [ ] Reject unknown / extra fields.
- [ ] Sanitize against XSS and injection.
- [ ] Prevent mass-assignment vulnerabilities.

---

## Architecture

- [ ] Clean Architecture (DDD style).
- [ ] Strict layer separation: `domain/entities`, `domain/services`,
      `domain/policies`, `repositories`, `controllers`.
- [ ] Business logic must **not** depend on framework or transport layers.
- [ ] Modules organized independently: `chat/`, `subscriptions/`.

## Technical constraints

- [ ] TypeScript strict mode enabled.
- [ ] Relational DB with **migrations**.
- [ ] Environment-based configuration.
- [ ] ESLint + Prettier configured and enforced.

## Observability & error handling

- [ ] Centralized error handling with structured JSON responses.
- [ ] Structured logging including request ID, user ID, response time.
- [ ] Health-check endpoint.
- [ ] Basic metrics endpoint (usage, subscriptions).

## Testing

- [ ] Unit tests: domain logic, quota calculation, subscription lifecycle.
- [ ] Integration tests: authenticated API access, rate limiting, security middleware.
- [ ] Auth provider **mocked** in tests (not bypassed).

## Submission

- [ ] Public GitHub repo named with your full name.
- [ ] `README.md`: architecture decisions, security model, setup instructions.
- [ ] Upload the provided test PDF into the repo.
- [ ] Reply to the email with the repo link within 48 hours.
