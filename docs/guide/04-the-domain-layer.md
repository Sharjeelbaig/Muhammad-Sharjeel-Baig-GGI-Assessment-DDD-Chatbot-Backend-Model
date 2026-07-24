# Lesson 04 — The Domain Layer (the DDD heart)

**Goal:** write the pure business model — value objects, entities, domain services,
and policies — with **zero** imports from Express, Prisma, or any SDK. This is the
part the assessment is really grading, and the part you'll be quizzed on.

Rule for this whole lesson: **if you type `import ... from 'express'` or
`'@prisma/client'`, stop — you're in the wrong layer.**

---

## Concepts recap (from Lesson 00, applied)

- **Value Object** = defined by its values, immutable, self-validating.
- **Entity** = defined by identity (`id`), owns its invariants, exposes behavior.
- **Domain Service** = business logic spanning multiple entities.
- **Policy** = a named rule, often an authorization/permission check.

Each has its own folder, because the assessment asks for that separation
explicitly:

| Building block | Lives in | Example |
|---|---|---|
| Entity / Value Object | `<module>/domain/entities/` | `Subscription`, `Tier`, `BillingPeriod` |
| Domain Service | `<module>/domain/services/` | `QuotaService` |
| Policy | `<module>/domain/policies/`, or `shared/domain/policies/` when reused | `assertOwnerOrAdmin` |
| Repository **interface** (port) | `<module>/domain/repositories/` | `SubscriptionRepository` (Lesson 05) |

We'll build each for real.

---

## Step 1 — Shared domain base (`src/shared/domain/`)

`actor.ts` — who is making a request, as the domain sees it (no HTTP here):

```ts
export type Role = 'user' | 'admin';

export interface Actor {
  readonly id: string;     // internal user id
  readonly role: Role;
}
```

A tiny helper for id generation so the domain doesn't reach for `crypto` directly:

`id.ts`:

```ts
import { randomUUID } from 'node:crypto';
export const newId = (): string => randomUUID();
```

> `node:crypto` is Node's standard library, not a framework — using it in the
> domain is fine. The line you must not cross is *frameworks and I/O* (Express,
> Prisma, network, filesystem).

---

## Step 2 — Value Objects

### `Tier` (chat + subscriptions share this concept)

`src/modules/subscriptions/domain/entities/tier.ts`:

```ts
export type TierName = 'basic' | 'pro' | 'enterprise';

interface TierSpec {
  readonly name: TierName;
  readonly maxMessages: number | null; // null = unlimited
  readonly monthlyPrice: number;
}

const SPECS: Record<TierName, TierSpec> = {
  basic: { name: 'basic', maxMessages: 10, monthlyPrice: 9.99 },
  pro: { name: 'pro', maxMessages: 100, monthlyPrice: 29.99 },
  enterprise: { name: 'enterprise', maxMessages: null, monthlyPrice: 199.99 },
};

export class Tier {
  private constructor(private readonly spec: TierSpec) {}

  static of(name: TierName): Tier {
    return new Tier(SPECS[name]);
  }

  get name(): TierName {
    return this.spec.name;
  }
  get maxMessages(): number | null {
    return this.spec.maxMessages;
  }
  get isUnlimited(): boolean {
    return this.spec.maxMessages === null;
  }

  priceFor(cycle: 'monthly' | 'yearly'): number {
    const monthly = this.spec.monthlyPrice;
    return cycle === 'monthly' ? monthly : Number((monthly * 12 * 0.8).toFixed(2)); // 20% yearly discount
  }
}
```

Notice: the Basic=10 / Pro=100 / Enterprise=unlimited rule lives in **one place**,
expressed as a value object. Nothing else in the app hardcodes those numbers.

### `BillingPeriod`

`src/modules/subscriptions/domain/entities/billing-period.ts`:

```ts
export type BillingCycle = 'monthly' | 'yearly';

export class BillingPeriod {
  private constructor(
    readonly start: Date,
    readonly end: Date,
  ) {}

  static from(start: Date, cycle: BillingCycle): BillingPeriod {
    const end = new Date(start);
    if (cycle === 'monthly') end.setMonth(end.getMonth() + 1);
    else end.setFullYear(end.getFullYear() + 1);
    return new BillingPeriod(start, end);
  }

  contains(at: Date): boolean {
    return at >= this.start && at < this.end;
  }
}
```

Immutable, self-contained date math. Unit-testable with zero setup.

---

## Step 3 — Entities

### `Subscription` (an aggregate root)

`src/modules/subscriptions/domain/entities/subscription.ts`. This is a **rich** entity: it
owns the rules for renewing, failing, and cancelling — you can't shove it into an
invalid state from outside.

```ts
import { newId } from '../../../../shared/domain/id';
import { Tier } from './tier';
import { BillingCycle, BillingPeriod } from './billing-period';

export type SubStatus = 'active' | 'inactive' | 'cancelled';

export interface SubscriptionProps {
  id: string;
  userId: string;
  tier: Tier;
  billingCycle: BillingCycle;
  autoRenew: boolean;
  status: SubStatus;
  remainingMessages: number | null; // null = unlimited
  price: number;
  startDate: Date;
  endDate: Date;
  renewalDate: Date;
}

export class Subscription {
  private constructor(private props: SubscriptionProps) {}

  /** Factory: create a fresh subscription for a user. */
  static create(input: {
    userId: string;
    tier: Tier;
    billingCycle: BillingCycle;
    autoRenew: boolean;
    now?: Date;
  }): Subscription {
    const now = input.now ?? new Date();
    const period = BillingPeriod.from(now, input.billingCycle);
    return new Subscription({
      id: newId(),
      userId: input.userId,
      tier: input.tier,
      billingCycle: input.billingCycle,
      autoRenew: input.autoRenew,
      status: 'active',
      remainingMessages: input.tier.maxMessages, // null for enterprise
      price: input.tier.priceFor(input.billingCycle),
      startDate: period.start,
      endDate: period.end,
      renewalDate: period.end,
    });
  }

  /** Rehydrate from persistence (used by the repository). */
  static rehydrate(props: SubscriptionProps): Subscription {
    return new Subscription(props);
  }

  // ---- queries ----
  get id() { return this.props.id; }
  get userId() { return this.props.userId; }
  get status() { return this.props.status; }
  get remainingMessages() { return this.props.remainingMessages; }
  get renewalDate() { return this.props.renewalDate; }
  get autoRenew() { return this.props.autoRenew; }
  get startDate() { return this.props.startDate; }

  isUnlimited(): boolean {
    return this.props.remainingMessages === null;
  }

  get endDate() { return this.props.endDate; }

  /**
   * Is this bundle still in service at `at`?
   *
   * `cancelled` still counts: cancelling stops the *renewal*, it does not confiscate
   * the cycle the user already paid for. `inactive` (payment failed) does not count.
   * Note the `endDate` check — an entity that ignored it would disagree with the
   * repository query, and your fake and your database would answer differently.
   */
  isServable(at: Date = new Date()): boolean {
    const live = this.props.status === 'active' || this.props.status === 'cancelled';
    return live && at < this.props.endDate;
  }

  /** Can this bundle cover one more message at `at`? */
  hasQuota(at: Date = new Date()): boolean {
    return this.isServable(at) && (this.isUnlimited() || this.props.remainingMessages! > 0);
  }

  // ---- behavior (invariants live here) ----

  /** Deduct one message. Throws if it can't — callers must check hasQuota() first. */
  consumeOne(at: Date = new Date()): void {
    if (!this.hasQuota(at)) throw new Error('no quota on this subscription');
    if (!this.isUnlimited()) this.props.remainingMessages! -= 1;
  }

  setAutoRenew(value: boolean): void {
    this.props.autoRenew = value;
  }

  /** Successful renewal: advance the period and refill quota. */
  renew(now: Date): void {
    const period = BillingPeriod.from(now, this.props.billingCycle);
    this.props.startDate = period.start;
    this.props.endDate = period.end;
    this.props.renewalDate = period.end;
    this.props.remainingMessages = this.props.tier.maxMessages;
    this.props.status = 'active';
  }

  /** Payment failed → out of service, quota not refilled. */
  markPaymentFailed(): void {
    this.props.status = 'inactive';
  }

  /**
   * Cancel: the current billing cycle becomes the last one. Auto-renew goes off and
   * the status records the cancellation, but the bundle keeps serving until
   * `endDate` — and every historical row is left untouched.
   */
  cancel(): void {
    this.props.autoRenew = false;
    this.props.status = 'cancelled';
  }

  toSnapshot(): Readonly<SubscriptionProps> {
    return { ...this.props };
  }
}
```

Read `cancel()`, `renew()`, `markPaymentFailed()` — those three methods *are* the
subscription-lifecycle requirement, expressed as domain behavior. The billing job
(Lesson 09) just calls them.

### `MonthlyFreeUsage` (entity for the 3-free-per-month rule)

`src/modules/chat/domain/entities/monthly-free-usage.ts`:

```ts
export class MonthlyFreeUsage {
  static readonly FREE_LIMIT = 3;

  constructor(
    readonly userId: string,
    readonly period: string, // "YYYY-MM"
    private used: number,
  ) {}

  get usedCount(): number {
    return this.used;
  }
  hasFree(): boolean {
    return this.used < MonthlyFreeUsage.FREE_LIMIT;
  }
  consumeOne(): void {
    if (!this.hasFree()) throw new Error('free quota exhausted');
    this.used += 1;
  }

  static periodOf(date: Date): string {
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }
}
```

The **monthly reset is automatic**: a new month = a new `period` string = a fresh
row starting at 0. No cron needed for correctness. That's a deliberate design
choice worth explaining.

### `ChatInteraction`

`src/modules/chat/domain/entities/chat-interaction.ts`:

```ts
import { newId } from '../../../../shared/domain/id';

export class ChatInteraction {
  private constructor(
    readonly id: string,
    readonly userId: string,
    readonly question: string,
    readonly answer: string,
    readonly tokenUsage: number,
    readonly requestId: string,
    readonly createdAt: Date,
  ) {}

  static create(input: {
    userId: string;
    question: string;
    answer: string;
    tokenUsage: number;
    requestId: string;
  }): ChatInteraction {
    return new ChatInteraction(
      newId(),
      input.userId,
      input.question,
      input.answer,
      input.tokenUsage,
      input.requestId,
      new Date(),
    );
  }
}
```

---

## Step 4 — Domain Services

Logic that spans entities. `QuotaService` decides *where* a message is charged. It
does **not** touch the database — it works on domain objects the use case hands it.

`src/modules/chat/domain/services/quota.service.ts`:

```ts
import { Subscription } from '../../../subscriptions/domain/entities/subscription';
import { MonthlyFreeUsage } from '../entities/monthly-free-usage';

export type QuotaDecision =
  | { source: 'free' }
  | { source: 'subscription'; subscription: Subscription };

/**
 * Pure decision: given the user's free-usage counter and their active bundles,
 * decide which source pays for this message — or return null (no quota).
 *
 * Rule for "latest remaining quota": among active bundles that still have quota,
 * pick the one with the LATEST startDate (most recently activated).
 */
export class QuotaService {
  decide(free: MonthlyFreeUsage, subscriptions: Subscription[]): QuotaDecision | null {
    if (free.hasFree()) return { source: 'free' };

    const candidate = subscriptions
      .filter((s) => s.hasQuota())
      .sort((a, b) => b.startDate.getTime() - a.startDate.getTime())[0];

    return candidate ? { source: 'subscription', subscription: candidate } : null;
  }
}
```

Note the [`data-model`](../reference/data-model.md) "latest remaining quota"
interpretation is centralized in that one `sort`. If the reviewer meant something
else, you change one line. **State the interpretation in your README.**

`BillingService` (subscriptions) is similarly pure — it decides the outcome of a
renewal given a payment result; you'll write it in Lesson 09.

---

## Step 5 — Policies (domain-level authorization)

The assessment requires authorization at **both** the controller and the domain
level. Policies are the domain half — the last line of defense.

`src/shared/domain/policies/ownership.policy.ts`:

```ts
import { Actor } from '../actor';
import { ForbiddenError } from '../../errors/app-error';

/** Reusable rule: only the owner or an admin may touch a resource. */
export function assertOwnerOrAdmin(actor: Actor, ownerId: string): void {
  if (actor.role !== 'admin' && actor.id !== ownerId) {
    throw new ForbiddenError('You may only access your own resources');
  }
}
```

Use it inside every use case that returns or mutates user-owned data (Lessons 08
and 09). Even if a controller guard is misconfigured, the domain refuses.

> **Interview gold:** "Authorization isn't only a middleware check. Ownership is a
> business rule, so it lives in the domain and runs regardless of how the request
> arrived. Defense in depth."

---

## Step 6 — Prove it's pure (a first unit test)

`test/unit/subscription.entity.test.ts` — no DB, no HTTP, runs in milliseconds:

```ts
import { Subscription } from '../../src/modules/subscriptions/domain/entities/subscription';
import { Tier } from '../../src/modules/subscriptions/domain/entities/tier';

test('basic bundle starts with 10 messages and decrements', () => {
  const sub = Subscription.create({
    userId: 'u1',
    tier: Tier.of('basic'),
    billingCycle: 'monthly',
    autoRenew: true,
  });
  expect(sub.remainingMessages).toBe(10);
  sub.consumeOne();
  expect(sub.remainingMessages).toBe(9);
});

test('enterprise is unlimited and never decrements', () => {
  const sub = Subscription.create({
    userId: 'u1',
    tier: Tier.of('enterprise'),
    billingCycle: 'yearly',
    autoRenew: true,
  });
  expect(sub.isUnlimited()).toBe(true);
  sub.consumeOne();
  expect(sub.remainingMessages).toBeNull();
});

test('cancel stops renewal but keeps the object usable this cycle', () => {
  const sub = Subscription.create({
    userId: 'u1', tier: Tier.of('pro'), billingCycle: 'monthly', autoRenew: true,
  });
  sub.cancel();
  expect(sub.status).toBe('cancelled');
  expect(sub.autoRenew).toBe(false);
});
```

(Jest is configured in Lesson 11; you can wire a minimal `jest.config` now if you
want these green immediately.)

---

## Checkpoint

- [ ] Every file under `modules/*/domain/` and `shared/domain/` imports **nothing**
      from `express` or `@prisma/client`. Grep to be sure:
      `grep -rE "express|@prisma/client" src/**/domain` returns nothing.
- [ ] The three subscription entity tests above pass.
- [ ] You can explain, out loud, why `Tier` is a value object and `Subscription`
      is an entity.

---

## Interview talking points

- "The domain layer has no framework imports at all — I can grep for `express`
  under `domain/` and get zero hits. That's the dependency rule enforced, not just
  claimed."
- "Business numbers (10/100/unlimited, prices) live in the `Tier` value object, so
  they can't drift across the codebase."
- "Entities are rich: `subscription.renew()` / `.cancel()` own their invariants, so
  the billing job can't produce an inconsistent subscription."
- "Ownership is a domain policy, giving me authorization at the domain level in
  addition to the controller guard."

Next: [Lesson 05 — Ports & adapters](05-ports-and-adapters.md).
