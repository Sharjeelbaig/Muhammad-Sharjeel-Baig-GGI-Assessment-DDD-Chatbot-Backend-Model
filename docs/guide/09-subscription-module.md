# Lesson 09 — Subscription Module (lifecycle + billing)

**Goal:** build subscription creation, the auto-renew billing job with simulated
random payment failures, and cancellation that preserves history.

Most of the hard logic already lives on the `Subscription` entity (Lesson 04) —
`create()`, `renew()`, `markPaymentFailed()`, `cancel()`. This lesson wires use
cases, a payment mock, and a cron around it.

---

## Concepts

- **The entity owns the rules; the use case orchestrates.** The billing job loads
  due subscriptions, asks a (mock) gateway to charge, and tells each entity to
  `renew()` or `markPaymentFailed()`. It contains no lifecycle rules itself.
- **Simulated payments fail randomly.** On failure → `inactive`. On success →
  refill + advance the period.
- **Cancellation is a status change, never a delete.** History
  (`chat_interactions`, `payment_attempts`, `quota_ledger`) is preserved.

---

## Step 1 — Mock payment gateway (`infrastructure/mock-payment-gateway.ts`)

```ts
import { env } from '../../../config/env';

export interface PaymentResult {
  success: boolean;
  reason?: string;
}

export interface PaymentGateway {
  charge(amount: number): Promise<PaymentResult>;
}

export class MockPaymentGateway implements PaymentGateway {
  async charge(_amount: number): Promise<PaymentResult> {
    const fails = Math.random() < env.PAYMENT_FAILURE_RATE; // configurable (default 0.2)
    return fails
      ? { success: false, reason: 'simulated_random_failure' }
      : { success: true };
  }
}
```

Setting `PAYMENT_FAILURE_RATE=0` (test) or `=1` makes billing deterministic for
unit tests — no randomness to fight.

## Step 2 — Create subscription use case (`application/create-subscription.ts`)

```ts
import { Actor } from '../../../shared/domain/actor';
import { SubscriptionRepository } from '../domain/repositories/subscription.repository';
import { Subscription } from '../domain/entities/subscription';
import { Tier, TierName } from '../domain/entities/tier';
import { BillingCycle } from '../domain/entities/billing-period';

export class CreateSubscription {
  constructor(private readonly repo: SubscriptionRepository) {}

  async execute(actor: Actor, input: { tier: TierName; billingCycle: BillingCycle; autoRenew: boolean }) {
    const sub = Subscription.create({
      userId: actor.id, // always the caller — never from the body (anti mass-assignment)
      tier: Tier.of(input.tier),
      billingCycle: input.billingCycle,
      autoRenew: input.autoRenew,
    });
    await this.repo.save(sub);
    return sub.toSnapshot();
  }
}
```

Note `userId: actor.id`. The owner is taken from the authenticated actor, **never**
from the request body — even if a client sends `userId`, it's ignored (and rejected
by the `.strict()` DTO anyway).

## Step 3 — Cancel + toggle auto-renew use cases

```ts
// application/cancel-subscription.ts
export class CancelSubscription {
  constructor(private readonly repo: SubscriptionRepository) {}
  async execute(actor: Actor, id: string) {
    const sub = await this.repo.findById(id);
    if (!sub) throw new NotFoundError('Subscription not found');
    assertOwnerOrAdmin(actor, sub.userId); // domain-level authz
    sub.cancel();                          // entity enforces the rule; history untouched
    await this.repo.save(sub);
    return sub.toSnapshot();
  }
}

// application/set-auto-renew.ts
export class SetAutoRenew {
  constructor(private readonly repo: SubscriptionRepository) {}
  async execute(actor: Actor, id: string, value: boolean) {
    const sub = await this.repo.findById(id);
    if (!sub) throw new NotFoundError('Subscription not found');
    assertOwnerOrAdmin(actor, sub.userId);
    sub.setAutoRenew(value);
    await this.repo.save(sub);
    return sub.toSnapshot();
  }
}
```

(Import `NotFoundError` and `assertOwnerOrAdmin` from `shared/`.)

## Step 4 — The billing job (`application/run-billing-cycle.ts`)

```ts
import { SubscriptionRepository } from '../domain/repositories/subscription.repository';
import { PaymentGateway } from '../infrastructure/mock-payment-gateway';
import { PaymentAttemptRepository } from '../domain/repositories/payment-attempt.repository';
import { logger } from '../../../shared/logging/logger';

export class RunBillingCycle {
  constructor(
    private readonly subs: SubscriptionRepository,
    private readonly payments: PaymentGateway,
    private readonly attempts: PaymentAttemptRepository,
  ) {}

  async execute(now = new Date()): Promise<{ renewed: number; failed: number }> {
    const due = await this.subs.findDueForRenewal(now);
    let renewed = 0, failed = 0;

    for (const sub of due) {
      if (!sub.autoRenew) continue; // cancelled / auto-renew off → let it lapse, keep history

      const snap = sub.toSnapshot();
      const result = await this.payments.charge(snap.price);
      await this.attempts.record({
        subscriptionId: snap.id,
        amount: snap.price,
        status: result.success ? 'success' : 'failed',
        reason: result.reason,
      });

      if (result.success) { sub.renew(now); renewed++; }
      else { sub.markPaymentFailed(); failed++; } // requirement: mark inactive

      await this.subs.save(sub);
    }
    logger.info({ renewed, failed }, 'billing_cycle_complete');
    return { renewed, failed };
  }
}
```

You'll need a tiny `PaymentAttemptRepository` port + Prisma adapter (mirror the
pattern from Lesson 05). Keep it minimal — just `record(...)`.

## Step 5 — Schedule it (`src/observability/scheduler.ts` or in `server.ts`)

For the assessment, a plain `setInterval` is fine and needs no extra dependency;
drive the interval from env so a demo runs fast:

```ts
import { buildContainer } from '../composition-root';

export function startBilling(intervalMs = 60_000) {
  const c = buildContainer();
  setInterval(() => {
    void c.runBillingCycle.execute().catch((e) => {
      // logged inside; swallow to keep the loop alive
    });
  }, intervalMs);
}
```

Call `startBilling()` from `server.ts` (not from `app.ts`, so tests that mount the
app don't spawn timers). If you prefer real cron semantics, swap in
`node-cron`/`@nestjs/schedule`.

## Step 6 — Router (`controllers/subscription.router.ts`)

```ts
export function subscriptionRouter(c: Container): Router {
  const r = Router();
  r.use(subscriptionLimiter);

  r.post('/subscriptions', validateBody(CreateSubscriptionDto), async (req, res, next) => {
    try { ok(res, await c.createSubscription.execute(req.actor!, req.body), 201); }
    catch (e) { next(e); }
  });

  r.get('/subscriptions', async (req, res, next) => {
    try {
      const targetUserId = (req.query.userId as string) ?? req.actor!.id;
      assertOwnerOrAdmin(req.actor!, targetUserId);
      ok(res, { items: await c.subscriptions.findByUser(targetUserId) });
    } catch (e) { next(e); }
  });

  r.get('/subscriptions/:id', async (req, res, next) => {
    try {
      const sub = await c.subscriptions.findById(req.params.id);
      if (!sub) throw new NotFoundError();
      assertOwnerOrAdmin(req.actor!, sub.userId);
      ok(res, sub.toSnapshot());
    } catch (e) { next(e); }
  });

  r.patch('/subscriptions/:id', validateBody(PatchSubscriptionDto), async (req, res, next) => {
    try { ok(res, await c.setAutoRenew.execute(req.actor!, req.params.id, req.body.autoRenew)); }
    catch (e) { next(e); }
  });

  r.post('/subscriptions/:id/cancel', async (req, res, next) => {
    try { ok(res, await c.cancelSubscription.execute(req.actor!, req.params.id)); }
    catch (e) { next(e); }
  });

  return r;
}
```

DTOs (both `.strict()`):

```ts
export const CreateSubscriptionDto = z.object({
  tier: z.enum(['basic', 'pro', 'enterprise']),
  billingCycle: z.enum(['monthly', 'yearly']),
  autoRenew: z.boolean(),
}).strict();

export const PatchSubscriptionDto = z.object({ autoRenew: z.boolean() }).strict();
```

Mount in `app.ts`: `app.use('/api/v1', subscriptionRouter(container));`

---

## Checkpoint

- [ ] `POST /subscriptions` for a Pro monthly returns `remainingMessages: 100`,
      computed `endDate`/`renewalDate`, and a `price`.
- [ ] Running the billing job with `PAYMENT_FAILURE_RATE=0` renews due subs
      (quota refilled, dates advanced).
- [ ] With `PAYMENT_FAILURE_RATE=1`, due subs become `inactive` and a failed
      `PaymentAttempt` is recorded.
- [ ] Cancel sets `status: cancelled`, `autoRenew: false`, and leaves all chat/
      payment history intact.
- [ ] A user cannot cancel another user's subscription (`403`).

---

## Interview talking points

- "Lifecycle rules live on the `Subscription` entity — `renew`, `markPaymentFailed`,
  `cancel` — so the billing job just orchestrates and can't create an inconsistent
  state."
- "Payment failures are simulated with a configurable rate; setting it to 0 or 1
  makes my lifecycle tests deterministic."
- "Cancellation is a status transition, never a delete — historical usage and
  payment records are preserved, as required."
- "The subscription owner is always the authenticated actor, never a body field —
  closing a mass-assignment hole at the use-case boundary."

Next: [Lesson 10 — Observability](10-observability.md).
