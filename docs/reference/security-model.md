# Authentication, Authorization & Security

This file is the "security model" section the README must explain.

## 1. Authentication — external provider only

- Identity provider: **Auth0** (OAuth2 + OIDC). Configured with:
  - Email/password database connection.
  - **Google** social connection (satisfies "at least one OAuth provider").
- The backend is a **resource server**: it never handles passwords, never issues
  its own tokens. It only **verifies** access tokens issued by Auth0.
- Custom auth is explicitly forbidden — we honor that.

### Token verification (server-side, every request)

Using `jose` with the provider's JWKS endpoint:

1. Fetch + cache JWKS (`https://<tenant>/.well-known/jwks.json`).
2. Verify RS256 signature.
3. Validate **issuer** (`iss` === configured issuer).
4. Validate **audience** (`aud` includes our API identifier).
5. Validate **expiry** (`exp`) and `nbf`/`iat` with small clock skew.
6. Map `sub` → local `users` row (create-on-first-login / JIT provisioning),
   load `role` from our DB (roles are **our** authority, not the token's).

```ts
const { payload } = await jwtVerify(token, JWKS, {
  issuer: env.OIDC_ISSUER,
  audience: env.OIDC_AUDIENCE,
  clockTolerance: 5,
});
```

## 2. "Possession is not enough" — DPoP proof-of-possession

Requirement: *possession of an access token alone must not be sufficient.*

We use **DPoP (RFC 9449)** — sender-constrained tokens. The client holds a
key pair; every request carries:

- `Authorization: DPoP <access_token>`
- `DPoP: <signed proof JWT>` whose header contains the client's public JWK.

Server checks, in `DpopGuard`:

1. Proof JWT signature verifies against the embedded public JWK.
2. `htm` (HTTP method) and `htu` (URL) in the proof match the actual request.
3. `iat` is within a short window (e.g. 60s) — **timestamp validation**.
4. `jti` (nonce) has **not been seen before** → store in `used_nonces`
   with TTL → **replay protection**.
5. The access token's `cnf.jkt` thumbprint equals the proof key's thumbprint
   (binds token to the key). A stolen bearer token without the private key is
   useless.

> **Simpler swap:** if DPoP is too much for the timebox, implement **HMAC request
> signing**: client signs `method|path|timestamp|nonce|bodyHash` with a
> per-session secret; server recomputes, rejects stale timestamps and reused
> nonces. This satisfies the same requirement (signing + nonce + timestamp).
> Document whichever you ship.

## 3. Authorization (RBAC) — enforced twice

Enforced at **both** layers, as required:

### Controller level
```ts
@Roles('admin')
@UseGuards(AuthGuard, DpopGuard, RolesGuard)
@Get('admin/metrics')
getMetrics() { /* ... */ }
```

### Domain-policy level (defense in depth)
Even if a controller guard is misconfigured, the domain refuses:
```ts
// chat/domain/policies/chat-access.policy.ts
export class ChatAccessPolicy {
  assertCanRead(requester: Actor, ownerId: string): void {
    if (requester.role !== 'admin' && requester.id !== ownerId) {
      throw new ForbiddenDomainError('CHAT_FORBIDDEN');
    }
  }
}
```
Every use-case calls the policy before returning data. Ownership checks
(`requester.id === resource.userId`) live here so no controller can bypass them.

## 4. Mandatory HTTP protections (wired in `main.ts`)

| Protection | Implementation |
|---|---|
| Secure headers | `helmet()` — HSTS, CSP, X-Content-Type-Options, frameguard |
| Restricted CORS | cors with an **allowlist** from `CORS_ORIGINS` env; credentials off unless needed |
| Request size limits | `bodyParser.json({ limit: '100kb' })` |
| Content-type validation | reject non-`application/json` on write routes (`requireJson` middleware) |
| Global timeout | `requestTimeout` middleware, `REQUEST_TIMEOUT_MS` → 503 on overrun |

> Implementations live in `src/shared/http/` — see
> [`../guide/07-http-hardening-and-validation.md`](../guide/07-http-hardening-and-validation.md).

## 5. Rate limiting (`express-rate-limit`)

Different limits per surface, keyed by **IP** and, once authenticated, by **user id**:

| Surface | Limit (example) | Key |
|---|---|---|
| Auth/token-exchange routes | 10 / min | IP |
| Chat endpoint | 20 / min | user id (fallback IP) |
| Subscription endpoints | 30 / min | user id |
| Global default | 100 / min | IP |

Each limiter uses a `keyGenerator` that picks the key: authenticated → `user:<id>`,
else → `ip:<addr>`. Return `429` with the structured error envelope.

## 6. Input validation & sanitization

- **zod** schemas with `.strict()`, applied by a `validateBody(schema)` middleware.
  `.strict()` **rejects** unknown keys rather than stripping them, which covers
  both "reject unknown/extra fields" and mass assignment in one rule.
- DTOs declare the exact allowed fields; parsing returns a typed object.
- **Never** spread request bodies into entities. Construct entities from explicit
  fields only (defense against mass assignment).
- XSS: `sanitize-html` on free-text (`question`) before persistence, and always
  return JSON (no HTML rendering) so stored content can't execute.
- Injection: Prisma uses parameterized queries. The one place we drop to raw SQL
  (the atomic quota transaction) uses `Prisma.sql` tagged templates, which are
  parameterized too — no string-concatenated SQL anywhere.

## 7. Threat-model summary (put a table like this in the README)

| Threat | Control |
|---|---|
| Stolen bearer token | DPoP sender-constraining |
| Replay of a captured request | nonce (`jti`) store + timestamp window |
| XSS via stored question | input sanitization + JSON-only responses + CSP |
| SQL injection | Prisma parameterization |
| Mass assignment | DTO allowlist, `forbidNonWhitelisted`, explicit mapping |
| Privilege escalation | roles from DB not token; policy checks in domain |
| Brute force / abuse | per-IP + per-user rate limits, tighter on auth |
| Oversized payload DoS | body size limit + request timeout |
| Cross-origin abuse | strict CORS allowlist |
| Info leak via errors | centralized filter returns typed codes, no stack traces |
