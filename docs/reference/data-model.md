# Data Model

## Entity-relationship overview

```
User ─┬─< ChatInteraction
      ├─< MonthlyFreeUsage        (one row per user per calendar month)
      ├─< Subscription ─┬─< PaymentAttempt
      │                 └─< QuotaLedger  (audit of each deduction)
      └─  role: user | admin
```

- A user has many chat interactions, many subscriptions, and one free-usage row
  per calendar month.
- Quota can be deducted from **free usage** or from a **subscription**; the
  `QuotaLedger` records which source paid for each interaction (audit trail).

## Tables

### `users`
| column | type | notes |
|---|---|---|
| id | uuid pk | internal id |
| auth_provider_sub | text unique | `sub` claim from Auth0 (external identity) |
| email | citext unique | from token/userinfo |
| role | enum(`user`,`admin`) | default `user` |
| created_at | timestamptz | |

> We **never** store passwords — auth is external. `auth_provider_sub` is the
> link between our records and the identity provider.

### `chat_interactions`
| column | type | notes |
|---|---|---|
| id | uuid pk | |
| user_id | uuid fk → users | |
| question | text | sanitized on input |
| answer | text | mocked OpenAI output |
| token_usage | int | mocked token count |
| request_id | text | correlates to logs |
| created_at | timestamptz | request metadata (timestamp) |

### `monthly_free_usage`
Tracks the 3 free messages per calendar month. The **period key makes reset
automatic** — a new month is simply a new row starting at 0.

| column | type | notes |
|---|---|---|
| id | uuid pk | |
| user_id | uuid fk → users | |
| period | char(7) | `YYYY-MM` (UTC calendar month) |
| used_count | int | default 0, capped at 3 |
| — | unique(user_id, period) | one row per user per month |

### `subscriptions`
| column | type | notes |
|---|---|---|
| id | uuid pk | |
| user_id | uuid fk → users | |
| tier | enum(`basic`,`pro`,`enterprise`) | |
| max_messages | int null | Basic=10, Pro=100, Enterprise=NULL (unlimited) |
| remaining_messages | int null | decremented on use; NULL = unlimited |
| price | numeric(10,2) | |
| billing_cycle | enum(`monthly`,`yearly`) | |
| auto_renew | boolean | default true |
| status | enum(`active`,`inactive`,`cancelled`) | |
| start_date | timestamptz | |
| end_date | timestamptz | end of current billing cycle |
| renewal_date | timestamptz | when the billing job should renew |
| created_at | timestamptz | |

Status semantics:
- `active` — within period, quota available, payments current.
- `inactive` — a payment failed; excluded from quota selection.
- `cancelled` — user cancelled; runs to `end_date` then never renews. History kept.

> **All three must agree.** `Subscription.isServable()` (domain),
> `findActiveWithQuota()` (Prisma), and the `FOR UPDATE` query in the atomic quota
> transaction encode this same predicate — `status IN ('active','cancelled') AND
> end_date > now()`. If you change one, change all three, or the in-memory fake and
> the database will answer differently for the same user.

### `payment_attempts` (billing simulation audit)
| column | type | notes |
|---|---|---|
| id | uuid pk | |
| subscription_id | uuid fk → subscriptions | |
| amount | numeric(10,2) | |
| status | enum(`success`,`failed`) | |
| reason | text null | e.g. `simulated_random_failure` |
| attempted_at | timestamptz | |

### `quota_ledger` (audit of every deduction — supports "preserve history")
| column | type | notes |
|---|---|---|
| id | uuid pk | |
| user_id | uuid fk → users | |
| chat_interaction_id | uuid fk → chat_interactions | |
| source | enum(`free`,`subscription`) | |
| subscription_id | uuid fk null | set when source=subscription |
| period | char(7) null | set when source=free |
| created_at | timestamptz | |

### `used_nonces` (replay protection for the PoP mechanism)
| column | type | notes |
|---|---|---|
| jti | text pk | DPoP proof id / request nonce |
| expires_at | timestamptz | TTL cleanup |

> In production this lives in Redis with a TTL; a table is the migration-friendly
> fallback so the reviewer needs no Redis.

## Prisma schema sketch

```prisma
enum Role { user admin }
enum Tier { basic pro enterprise }
enum BillingCycle { monthly yearly }
enum SubStatus { active inactive cancelled }
enum PaymentStatus { success failed }
enum QuotaSource { free subscription }

model User {
  id               String   @id @default(uuid())
  authProviderSub  String   @unique
  email            String   @unique
  role             Role     @default(user)
  createdAt        DateTime @default(now())
  interactions     ChatInteraction[]
  subscriptions    Subscription[]
  freeUsage        MonthlyFreeUsage[]
}

model MonthlyFreeUsage {
  id        String @id @default(uuid())
  userId    String
  period    String            // "YYYY-MM"
  usedCount Int    @default(0)
  user      User   @relation(fields: [userId], references: [id])
  @@unique([userId, period])
}

model Subscription {
  id                String       @id @default(uuid())
  userId            String
  tier              Tier
  maxMessages       Int?
  remainingMessages Int?
  price             Decimal      @db.Decimal(10,2)
  billingCycle      BillingCycle
  autoRenew         Boolean      @default(true)
  status            SubStatus    @default(active)
  startDate         DateTime
  endDate           DateTime
  renewalDate       DateTime
  createdAt         DateTime     @default(now())
  user              User         @relation(fields: [userId], references: [id])
  payments          PaymentAttempt[]
  @@index([userId, status])
  @@index([status, renewalDate])
}
// ... ChatInteraction, PaymentAttempt, QuotaLedger, UsedNonce analogous
```

## Concurrency-critical indexes

- `subscriptions (user_id, status)` — fast lookup of a user's active bundles.
- `subscriptions (status, renewal_date)` — the billing cron scans due renewals.
- `monthly_free_usage unique(user_id, period)` — one atomic upsert target.

See `../guide/08-chat-module.md` for the row-locking strategy that uses these.
