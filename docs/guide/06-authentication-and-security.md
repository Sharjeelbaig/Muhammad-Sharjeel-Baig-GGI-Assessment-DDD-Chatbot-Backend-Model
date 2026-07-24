# Lesson 06 — Authentication & Authorization

**Goal:** protect every endpoint with an **external** identity provider, verify
tokens server-side, make a stolen token useless (proof-of-possession), and enforce
RBAC at both the controller and domain level.

Full threat model: [`docs/reference/security-model.md`](../reference/security-model.md).

---

## Concepts

- **You are a resource server, not an auth server.** The IdP (Auth0/Keycloak)
  issues tokens; you only **verify** them. The assessment forbids custom auth.
- **Verify server-side using JWKS.** The IdP publishes public keys at a JWKS URL.
  You validate the token's signature, `iss`, `aud`, and `exp` on every request.
- **Possession must not be enough.** A bearer token that's been copied should not
  work. **DPoP** (RFC 9449) binds the token to a key only the real client holds;
  each request carries a fresh signed proof. Plus a nonce/timestamp check stops
  replay.
- **RBAC twice.** A controller guard checks the role; the domain policy (Lesson 04)
  re-checks ownership. Defense in depth.

---

## Step 0 — Set up the IdP (once)

Pick one:

- **Auth0** (fastest): create an API (sets the `audience`), enable a
  Database (email/password) connection and the **Google** social connection.
  Note your issuer `https://TENANT.auth0.com/`, the audience, and the JWKS URI.
- **Keycloak** (self-hosted, no signup): run it in Docker, create a realm + client,
  add Google as an identity provider. Same JWKS/OIDC flow.

Put the three values in `.env` (`OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URI`).

> In tests you'll **mock the IdP** with a local JWKS (Lesson 11) — mock, not bypass.

## Step 1 — Verify access tokens (`src/shared/security/jwt-verifier.ts`)

```ts
import { createRemoteJWKSet, jwtVerify, JWTPayload } from 'jose';
import { env } from '../../config/env';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';

const JWKS = createRemoteJWKSet(new URL(env.OIDC_JWKS_URI!)); // cached + auto-rotated

export interface VerifiedToken {
  sub: string;
  email: string;
  cnfJkt?: string; // DPoP key thumbprint bound into the token (cnf.jkt)
  raw: JWTPayload;
}

export async function verifyAccessToken(token: string): Promise<VerifiedToken> {
  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: env.OIDC_ISSUER,       // validate iss
      audience: env.OIDC_AUDIENCE,   // validate aud
      clockTolerance: 5,             // validate exp/nbf with small skew
    });
    return {
      sub: String(payload.sub),
      email: String(payload['email'] ?? ''),
      cnfJkt: (payload['cnf'] as { jkt?: string } | undefined)?.jkt,
      raw: payload,
    };
  } catch {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'Invalid or expired token');
  }
}
```

`createRemoteJWKSet` fetches and caches the IdP's keys and handles rotation — you
never hardcode a public key.

## Step 2 — DPoP proof-of-possession (`src/shared/security/dpop.ts`)

The client sends two headers:
`Authorization: DPoP <access_token>` and `DPoP: <proof-jwt>`. The proof is a short
JWT **signed by the client's private key**, with its public JWK in the header.

```ts
import { jwtVerify, calculateJwkThumbprint, importJWK, JWK } from 'jose';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';
import { nonceStore } from './nonce-store';

const MAX_AGE_SEC = 60;

export async function verifyDpop(input: {
  proof: string;
  method: string;
  url: string;
  tokenCnfJkt?: string;
}): Promise<void> {
  const { proof, method, url, tokenCnfJkt } = input;

  // The proof's own header carries the public key it's signed with.
  const header = JSON.parse(Buffer.from(proof.split('.')[0]!, 'base64url').toString());
  const jwk = header.jwk as JWK | undefined;
  if (!jwk || header.typ !== 'dpop+jwt') {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'Malformed DPoP proof');
  }

  const key = await importJWK(jwk, header.alg);
  const { payload } = await jwtVerify(proof, key); // verify self-signature

  // 1. method + url must match this exact request
  if (payload['htm'] !== method || payload['htu'] !== url) {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'DPoP htm/htu mismatch');
  }
  // 2. timestamp window (replay protection, part 1)
  const iat = Number(payload['iat'] ?? 0);
  if (Math.abs(Date.now() / 1000 - iat) > MAX_AGE_SEC) {
    throw new AppError(ErrorCode.REPLAY_DETECTED, 'DPoP proof expired');
  }
  // 3. nonce not reused (replay protection, part 2)
  const jti = String(payload['jti'] ?? '');
  if (!jti || (await nonceStore.seen(jti))) {
    throw new AppError(ErrorCode.REPLAY_DETECTED, 'DPoP proof replayed');
  }
  await nonceStore.remember(jti, MAX_AGE_SEC);

  // 4. the token must be bound to THIS key (cnf.jkt === thumbprint(jwk))
  const thumb = await calculateJwkThumbprint(jwk);
  if (tokenCnfJkt && tokenCnfJkt !== thumb) {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'Token not bound to DPoP key');
  }
}
```

`src/shared/security/nonce-store.ts` — swap the Map for Redis or the `UsedNonce`
table in production:

```ts
class NonceStore {
  private seenAt = new Map<string, number>();
  async seen(jti: string): Promise<boolean> {
    this.gc();
    return this.seenAt.has(jti);
  }
  async remember(jti: string, ttlSec: number): Promise<void> {
    this.seenAt.set(jti, Date.now() + ttlSec * 1000);
  }
  private gc(): void {
    const now = Date.now();
    for (const [k, exp] of this.seenAt) if (exp < now) this.seenAt.delete(k);
  }
}
export const nonceStore = new NonceStore();
```

> **Too much for the timebox?** The fallback the assessment accepts is **HMAC
> request signing**: client signs `method|path|timestamp|nonce|sha256(body)` with a
> per-session secret; server recomputes and rejects stale timestamps + reused
> nonces. Same guarantees, simpler crypto. Ship one, document which.

## Step 3 — The auth middleware (`src/shared/security/auth.middleware.ts`)

Ties it together: verify token → verify DPoP → load/provision the user → attach an
`Actor` to the request. **No route is reachable without passing this.**

```ts
import { RequestHandler } from 'express';
import { verifyAccessToken } from './jwt-verifier';
import { verifyDpop } from './dpop';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';
import { UserRepository } from '../../modules/users/domain/user.repository';
import { Actor } from '../domain/actor';
import { getContext } from '../logging/context';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { actor?: Actor }
  }
}

export function authMiddleware(users: UserRepository): RequestHandler {
  return async (req, _res, next) => {
    try {
      const header = req.header('authorization') ?? '';
      const [scheme, token] = header.split(' ');
      if (scheme !== 'DPoP' || !token) {
        throw new AppError(ErrorCode.UNAUTHENTICATED, 'Missing DPoP authorization');
      }
      const proof = req.header('dpop');
      if (!proof) throw new AppError(ErrorCode.UNAUTHENTICATED, 'Missing DPoP proof');

      const verified = await verifyAccessToken(token);
      const url = `${req.protocol}://${req.get('host')}${req.originalUrl.split('?')[0]}`;
      await verifyDpop({ proof, method: req.method, url, tokenCnfJkt: verified.cnfJkt });

      const user = await users.upsertFromToken({ sub: verified.sub, email: verified.email });
      const actor: Actor = { id: user.id, role: user.role };
      req.actor = actor;

      const ctx = getContext();
      if (ctx) ctx.userId = actor.id; // logs now carry the user id
      next();
    } catch (err) {
      next(err);
    }
  };
}
```

Two important details:
- The **role comes from your DB**, not from the token. Never trust a `role` claim —
  an IdP misconfig shouldn't grant admin.
- On first login the user is **provisioned just-in-time** (`upsertFromToken`).

## Step 4 — RBAC guard at the controller level (`src/shared/security/rbac.ts`)

```ts
import { RequestHandler } from 'express';
import { Role } from '../domain/actor';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.actor) return next(new AppError(ErrorCode.UNAUTHENTICATED, 'Not authenticated'));
    if (!roles.includes(req.actor.role)) {
      return next(new AppError(ErrorCode.FORBIDDEN, 'Insufficient role'));
    }
    next();
  };
}
```

Usage (Lesson 10 admin route): `router.get('/admin/metrics', requireRole('admin'), handler)`.

## Step 5 — RBAC at the domain level (already built)

Recall `assertOwnerOrAdmin(actor, ownerId)` from Lesson 04. Every use case that
returns user data calls it. So authorization is enforced **twice**:

1. `requireRole('admin')` on admin routes (controller level).
2. `assertOwnerOrAdmin(...)` inside the use case (domain level).

That's the exact requirement — enforced at both levels — satisfied.

## Step 6 — Wire auth into `app.ts`

```ts
// after express.json(), before feature routers:
const container = buildContainer();
app.use('/api', authMiddleware(container.users)); // everything under /api is protected
// mount chat + subscription routers under /api/v1 (Lessons 08/09)
```

`/health` stays outside `/api` so orchestrators can probe liveness. Document that
it returns only up/down (no data), so it isn't a "bypassable" data endpoint.

---

## Checkpoint

- [ ] A request to any `/api/...` route with no token → `401 UNAUTHENTICATED`.
- [ ] A valid token but missing/invalid DPoP proof → `401`.
- [ ] A replayed DPoP proof (same `jti` twice) → `401 REPLAY_DETECTED`.
- [ ] A `user`-role token on an `admin` route → `403 FORBIDDEN`.
- [ ] Logs for authenticated requests include `userId`.

(You'll automate all of these in Lesson 11 with a mocked IdP.)

---

## Interview talking points

- "Auth is fully external — I'm a resource server verifying JWTs against the IdP's
  JWKS, checking issuer, audience, and expiry on every request."
- "Possession isn't enough: DPoP binds the token to a client-held key and every
  request carries a fresh signed proof with a nonce and timestamp, so a stolen
  bearer token and a captured request both fail."
- "Roles come from my database, not the token, so a token claim can't escalate
  privilege."
- "Authorization is enforced at two levels — a controller role guard and a domain
  ownership policy — so a transport-layer mistake still can't leak another user's
  data."

Next: [Lesson 07 — HTTP hardening & validation](07-http-hardening-and-validation.md).
