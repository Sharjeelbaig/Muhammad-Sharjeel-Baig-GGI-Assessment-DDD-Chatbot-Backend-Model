# API Reference

Base path: `/api/v1`. **All** routes require `Authorization: DPoP <token>` +
`DPoP: <proof>` (see `../guide/06-authentication-and-security.md`). Health/metrics rules noted below.
Every response uses the shared envelope (`../guide/10-observability.md`).

## Auth model per route

- `user` — must own the resource (enforced at controller **and** domain policy).
- `admin` — system-wide.
- Health is public-ish (liveness), metrics is `admin`-only.

## Chat

### `POST /api/v1/chat`
Ask a question. Rate limit: 20/min per user.

Request:
```json
{ "question": "Explain DDD in one line." }
```
`question`: required, string, 1–4000 chars, sanitized. No other fields accepted.

Success `200`:
```json
{
  "data": {
    "interactionId": "uuid",
    "answer": "Mocked answer to: ...",
    "tokensUsed": 173,
    "quotaSource": "free"        // "free" | "subscription"
  },
  "meta": { "requestId": "req_..." }
}
```

Quota exhausted `402`:
```json
{ "error": { "code": "QUOTA_EXCEEDED", "message": "...", "requestId": "req_..." } }
```

### `GET /api/v1/chat/history?page=1&limit=20`
Requester's own interactions. Admin may add `?userId=<uuid>`.

## Subscriptions

### `POST /api/v1/subscriptions`
```json
{ "tier": "pro", "billingCycle": "monthly", "autoRenew": true }
```
Returns the created subscription (with computed dates, price, remaining messages).

### `GET /api/v1/subscriptions`
List own. Admin: `?userId=` to view another user's.

### `GET /api/v1/subscriptions/:id`
Owner or admin only.

### `PATCH /api/v1/subscriptions/:id`
```json
{ "autoRenew": false }
```
Only `autoRenew` is mutable here. Unknown fields rejected.

### `POST /api/v1/subscriptions/:id/cancel`
Cancels: ends current cycle, stops renewals, preserves history.

## Admin & analytics

### `GET /api/v1/admin/metrics` — `admin`
System-wide counters (total users, active subscriptions by tier, messages today,
payment success rate).

### `GET /api/v1/admin/users/:id/usage` — `admin`
Per-user usage breakdown (free + per-subscription consumption from `quota_ledger`).

## Observability

### `GET /health` — liveness/readiness
Express handler calling `pingDb()`: checks DB connectivity. Returns `200`/`503`. Minimal info; no
secrets. May be reachable without a token for orchestrator probes (document this
explicitly since "no open endpoints" is a rule — health returns only up/down).

### `GET /metrics` — `admin`
Basic app metrics: request counts, quota usage totals, active subscriptions.

## Standard error codes (shared `ErrorCode` enum)

| HTTP | code | when |
|---|---|---|
| 400 | `VALIDATION_ERROR` | schema failure, unknown fields |
| 401 | `UNAUTHENTICATED` | missing/invalid token or DPoP proof |
| 401 | `REPLAY_DETECTED` | reused nonce / stale timestamp |
| 402 | `QUOTA_EXCEEDED` | no free or subscription quota |
| 403 | `FORBIDDEN` | authenticated but not allowed (RBAC/ownership) |
| 404 | `NOT_FOUND` | resource missing or not owned |
| 409 | `CONFLICT` | e.g. concurrent-modification retry exhausted |
| 413 | `PAYLOAD_TOO_LARGE` | body over size limit |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | non-JSON content-type |
| 429 | `RATE_LIMITED` | throttled |
| 503 | `REQUEST_TIMEOUT` | request exceeded `REQUEST_TIMEOUT_MS` |
| 500 | `INTERNAL_ERROR` | unhandled failure (details logged, never returned) |

These are exactly the members of the `ErrorCode` enum in
`src/shared/errors/error-codes.ts`; `STATUS_FOR` in that file is the single source
of truth for the HTTP status mapping. `GET /health` is the one route that returns a
bare `503` without an error envelope, since orchestrator probes read the status code.

## Example authenticated request (README quickstart)

```bash
curl -X POST http://localhost:3000/api/v1/chat \
  -H "Authorization: DPoP $ACCESS_TOKEN" \
  -H "DPoP: $DPOP_PROOF" \
  -H "Content-Type: application/json" \
  -d '{"question":"hello"}'
```
