# Lesson 11 — Testing (mock the IdP, don't bypass it)

**Goal:** write the unit and integration tests the assessment names, including the
tricky bits: **mocking the auth provider without bypassing auth**, and proving the
quota deduction is concurrency-safe.

---

## Concepts

- **Mock, not bypass.** The rule: *"Authentication provider must be mocked in tests,
  not bypassed."* So you do **not** add a flag that skips the auth middleware.
  Instead you run a **local JWKS**: generate a keypair in test setup, sign *real*
  tokens with it, and point the verifier at your local key set. The full
  verification path (signature, `iss`, `aud`, `exp`, DPoP) executes for real.
- **Unit tests are pure** (domain + use cases with in-memory fakes) — no DB, no
  HTTP, milliseconds.
- **Integration tests hit the real app** via supertest against a real Postgres.

---

## Step 1 — Jest config

`jest.config.js`:

```js
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testTimeout: 20000,
  coverageDirectory: 'coverage',
};
```

## Step 2 — The auth test helper (local JWKS = mocked IdP)

`test/helpers/auth.ts`. This is the crux — study it.

```ts
import { generateKeyPair, exportJWK, SignJWT, calculateJwkThumbprint, JWK } from 'jose';

export const TEST_ISSUER = 'https://test-idp.local/';
export const TEST_AUDIENCE = 'https://api.ggi.local';

let idpPrivate: CryptoKey;
export let idpJwks: { keys: JWK[] };

/** Call once in setup: creates the IdP signing key + its public JWKS. */
export async function initTestIdp() {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  idpPrivate = privateKey;
  const pub = await exportJWK(publicKey);
  pub.kid = 'test-key';
  pub.alg = 'RS256';
  idpJwks = { keys: [pub] };
}

/** A client key pair (for DPoP), plus its thumbprint. */
export async function makeClientKey() {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const jwk = await exportJWK(publicKey);
  jwk.alg = 'ES256';
  const jkt = await calculateJwkThumbprint(jwk);
  return { privateKey, publicJwk: jwk, jkt };
}

/** A real access token, signed by the mock IdP, bound to a DPoP key. */
export async function issueToken(opts: { sub: string; email: string; jkt: string }) {
  return new SignJWT({ email: opts.email, cnf: { jkt: opts.jkt } })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setSubject(opts.sub)
    .setIssuer(TEST_ISSUER)
    .setAudience(TEST_AUDIENCE)
    .setExpirationTime('5m')
    .sign(idpPrivate);
}

/** A fresh DPoP proof for one request. */
export async function makeDpopProof(client: Awaited<ReturnType<typeof makeClientKey>>, method: string, url: string, jti = crypto.randomUUID()) {
  return new SignJWT({ htm: method, htu: url, jti })
    .setProtectedHeader({ alg: 'ES256', typ: 'dpop+jwt', jwk: client.publicJwk })
    .setIssuedAt()
    .sign(client.privateKey);
}
```

Point the verifier at the local JWKS. Either export a settable JWKS in
`jwt-verifier.ts` for tests, or (cleaner) mock the module:

```ts
jest.mock('jose', () => {
  const actual = jest.requireActual('jose');
  return {
    ...actual,
    createRemoteJWKSet: () => actual.createLocalJWKSet(require('./auth').idpJwks),
  };
});
```

And set `OIDC_ISSUER`/`OIDC_AUDIENCE`/`OIDC_JWKS_URI` env to the test values before
importing the app.

## Step 3 — Unit tests (required: domain, quota, lifecycle)

`test/unit/quota.service.test.ts`:

```ts
import { QuotaService } from '../../src/modules/chat/domain/services/quota.service';
import { MonthlyFreeUsage } from '../../src/modules/chat/domain/entities/monthly-free-usage';
import { Subscription } from '../../src/modules/subscriptions/domain/entities/subscription';
import { Tier } from '../../src/modules/subscriptions/domain/entities/tier';

const svc = new QuotaService();

test('uses free quota while under the limit', () => {
  const free = new MonthlyFreeUsage('u1', '2026-07', 0);
  expect(svc.decide(free, [])).toEqual({ source: 'free' });
});

test('falls through to the most recently started bundle with quota', () => {
  const free = new MonthlyFreeUsage('u1', '2026-07', 3); // exhausted
  const older = Subscription.create({ userId: 'u1', tier: Tier.of('basic'), billingCycle: 'monthly', autoRenew: true, now: new Date('2026-01-01') });
  const newer = Subscription.create({ userId: 'u1', tier: Tier.of('pro'), billingCycle: 'monthly', autoRenew: true, now: new Date('2026-06-01') });
  const d = svc.decide(free, [older, newer]);
  expect(d).toEqual({ source: 'subscription', subscription: newer });
});

test('returns null when nothing has quota', () => {
  const free = new MonthlyFreeUsage('u1', '2026-07', 3);
  expect(svc.decide(free, [])).toBeNull();
});
```

`test/unit/billing.test.ts` — drive `RunBillingCycle` with in-memory fakes and a
fake gateway forced to succeed/fail; assert renew vs inactive + attempt recorded.
(Reuse the `InMemorySubscriptionRepo` from Lesson 05.)

## Step 4 — Integration tests (required areas)

`test/integration/auth.test.ts`:

```ts
import request from 'supertest';
// import createApp AFTER env + jose mock are set up

test('no token → 401', async () => {
  await request(app).post('/api/v1/chat').send({ question: 'hi' }).expect(401);
});

test('valid token + DPoP → 200 and consumes free quota', async () => {
  const client = await makeClientKey();
  const token = await issueToken({ sub: 'dev|user', email: 'user@ggi.local', jkt: client.jkt });
  const url = 'http://127.0.0.1/api/v1/chat';
  const proof = await makeDpopProof(client, 'POST', url);
  const res = await request(app)
    .post('/api/v1/chat')
    .set('Authorization', `DPoP ${token}`)
    .set('DPoP', proof)
    .set('Content-Type', 'application/json')
    .send({ question: 'hi' })
    .expect(200);
  expect(res.body.data.quotaSource).toBe('free');
});

test('replayed DPoP proof → 401', async () => {
  const client = await makeClientKey();
  const token = await issueToken({ sub: 'dev|user', email: 'user@ggi.local', jkt: client.jkt });
  const proof = await makeDpopProof(client, 'POST', 'http://127.0.0.1/api/v1/chat', 'reused-jti');
  const send = () => request(app).post('/api/v1/chat').set('Authorization', `DPoP ${token}`).set('DPoP', proof).send({ question: 'hi' });
  await send();                 // first use ok (or quota error, still 2xx/402)
  await send().expect(401);     // replay rejected
});
```

Also test:
- **RBAC:** a `user` token hitting `/api/v1/metrics` → `403`; an `admin` token → `200`.
- **Cross-user:** user A reading `?userId=<B>` on `/chat/history` → `403`.
- **Rate limiting:** loop past `chatLimiter` → `429`.
- **Security middleware:** unknown body field → `400`; `text/plain` → `415`;
  oversized body → `413`; helmet header present; disallowed origin blocked.

## Step 5 — The concurrency test (the important one)

`test/integration/concurrency.test.ts`:

```ts
test('exactly one of N parallel chats consumes the last message', async () => {
  // seed: user with free exhausted + a Basic bundle set to remainingMessages = 1
  await seedUserWithOneMessageLeft('dev|user');

  const client = await makeClientKey();
  const token = await issueToken({ sub: 'dev|user', email: 'user@ggi.local', jkt: client.jkt });

  const fire = async () => {
    const proof = await makeDpopProof(client, 'POST', 'http://127.0.0.1/api/v1/chat'); // unique jti each
    return request(app).post('/api/v1/chat').set('Authorization', `DPoP ${token}`).set('DPoP', proof).send({ question: 'x' });
  };

  const results = await Promise.all(Array.from({ length: 10 }, fire));
  const ok = results.filter((r) => r.status === 200).length;
  const denied = results.filter((r) => r.status === 402).length;

  expect(ok).toBe(1);      // only one succeeds
  expect(denied).toBe(9);  // the rest are QUOTA_EXCEEDED
});
```

This passes only because of the `FOR UPDATE SKIP LOCKED` + guarded decrement from
Lesson 08. If you ever see `ok > 1`, your transaction isn't actually serializing —
a great thing to be able to explain.

## Step 6 — The `mint-token` dev helper (`scripts/mint-token.ts`)

For manual curling against a real IdP is awkward (DPoP proofs expire fast). Provide
a script that, in dev, prints a ready-to-use token + proof for a given method/URL:

```ts
// prints: export TOKEN=... ; export PROOF=...
// build a client key, issue a dev token (or exchange with your IdP), print a proof
```

Wire it as `"token": "tsx scripts/mint-token.ts POST /api/v1/chat"`.

---

## Checkpoint

- [ ] `npm test` runs unit + integration green.
- [ ] Auth path is exercised for real (local JWKS), not skipped.
- [ ] Replay, RBAC, cross-user, rate-limit, and middleware tests pass.
- [ ] The 10-parallel concurrency test shows exactly one success.
- [ ] `jest --coverage` shows meaningful coverage on `domain/` + `application/`.

---

## Interview talking points

- "I mock the IdP, I don't bypass auth: tests spin a local JWKS and sign real
  tokens, so signature/iss/aud/exp and DPoP all run — the same code path production
  uses."
- "The headline integration test fires ten concurrent chats at a one-message bundle
  and asserts exactly one 200 and nine 402s — proof the deduction is atomic."
- "Unit tests need no database because the domain depends only on repository
  interfaces; I inject in-memory fakes."

Next: [Lesson 12 — README, CI & submit](12-readme-ci-and-submit.md).
