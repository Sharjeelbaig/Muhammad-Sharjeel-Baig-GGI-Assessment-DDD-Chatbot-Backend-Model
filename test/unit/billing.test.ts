import { RunBillingCycle } from '../../src/modules/subscriptions/application/run-billing-cycle';
import { Subscription } from '../../src/modules/subscriptions/domain/entities/subscription';
import { Tier } from '../../src/modules/subscriptions/domain/entities/tier';
import {
  PaymentGateway,
  PaymentResult,
} from '../../src/modules/subscriptions/infrastructure/mock-payment-gateway';
import {
  PaymentAttemptRecord,
  PaymentAttemptRepository,
} from '../../src/modules/subscriptions/domain/repositories/payment-attempt.repository';
import { InMemorySubscriptionRepository } from '../fakes/in-memory-subscription.repository';

/** A gateway with the randomness removed, so the lifecycle is what's under test. */
class StubGateway implements PaymentGateway {
  constructor(private readonly outcome: PaymentResult) {}
  charge(): Promise<PaymentResult> {
    return Promise.resolve(this.outcome);
  }
}

class InMemoryPaymentAttempts implements PaymentAttemptRepository {
  readonly recorded: PaymentAttemptRecord[] = [];
  record(attempt: PaymentAttemptRecord): Promise<void> {
    this.recorded.push(attempt);
    return Promise.resolve();
  }
}

const LAST_MONTH = new Date('2026-06-01T00:00:00Z');
const NOW = new Date('2026-07-02T00:00:00Z');

function dueBundle(autoRenew = true): Subscription {
  // Started last month on a monthly cycle, so its renewal date has passed.
  return Subscription.create({
    userId: 'u1',
    tier: Tier.of('basic'),
    billingCycle: 'monthly',
    autoRenew,
    now: LAST_MONTH,
  });
}

describe('RunBillingCycle', () => {
  it('renews and refills quota when the payment succeeds', async () => {
    const subs = new InMemorySubscriptionRepository();
    const attempts = new InMemoryPaymentAttempts();
    const sub = dueBundle();
    sub.consumeOne(LAST_MONTH); // spend one so the refill is observable
    await subs.save(sub);

    const result = await new RunBillingCycle(
      subs,
      new StubGateway({ success: true }),
      attempts,
    ).execute(NOW);

    expect(result).toEqual({ renewed: 1, failed: 0, skipped: 0 });
    expect(sub.status).toBe('active');
    expect(sub.remainingMessages).toBe(10);
    expect(sub.renewalDate.getTime()).toBeGreaterThan(NOW.getTime());
    expect(attempts.recorded).toEqual([
      expect.objectContaining({ subscriptionId: sub.id, status: 'success' }),
    ]);
  });

  it('marks the bundle inactive and records the reason when payment fails', async () => {
    const subs = new InMemorySubscriptionRepository();
    const attempts = new InMemoryPaymentAttempts();
    const sub = dueBundle();
    await subs.save(sub);

    const result = await new RunBillingCycle(
      subs,
      new StubGateway({ success: false, reason: 'simulated_random_failure' }),
      attempts,
    ).execute(NOW);

    expect(result).toEqual({ renewed: 0, failed: 1, skipped: 0 });
    expect(sub.status).toBe('inactive');
    // Quota is not refilled on a failed charge.
    expect(sub.remainingMessages).toBe(10);
    expect(attempts.recorded[0]).toMatchObject({
      status: 'failed',
      reason: 'simulated_random_failure',
    });
  });

  it('lets a bundle with auto-renew off lapse without charging it', async () => {
    const subs = new InMemorySubscriptionRepository();
    const attempts = new InMemoryPaymentAttempts();
    await subs.save(dueBundle(false));

    const result = await new RunBillingCycle(
      subs,
      new StubGateway({ success: true }),
      attempts,
    ).execute(NOW);

    expect(result).toEqual({ renewed: 0, failed: 0, skipped: 1 });
    expect(attempts.recorded).toHaveLength(0);
  });

  it('never charges a cancelled bundle', async () => {
    const subs = new InMemorySubscriptionRepository();
    const attempts = new InMemoryPaymentAttempts();
    const sub = dueBundle();
    sub.cancel();
    await subs.save(sub);

    const result = await new RunBillingCycle(
      subs,
      new StubGateway({ success: true }),
      attempts,
    ).execute(NOW);

    expect(result.renewed).toBe(0);
    expect(attempts.recorded).toHaveLength(0);
  });
});

describe('Subscription lifecycle', () => {
  it('keeps serving the cycle the user already paid for after cancelling', () => {
    const sub = Subscription.create({
      userId: 'u1',
      tier: Tier.of('pro'),
      billingCycle: 'monthly',
      autoRenew: true,
    });

    sub.cancel();

    expect(sub.status).toBe('cancelled');
    expect(sub.autoRenew).toBe(false);
    // Cancelling ends the renewal, not the quota already bought.
    expect(sub.hasQuota()).toBe(true);
    expect(sub.remainingMessages).toBe(100);
  });

  it('stops serving once the paid period is over', () => {
    const sub = Subscription.create({
      userId: 'u1',
      tier: Tier.of('pro'),
      billingCycle: 'monthly',
      autoRenew: true,
      now: LAST_MONTH,
    });

    expect(sub.isServable(LAST_MONTH)).toBe(true);
    expect(sub.isServable(new Date('2026-08-01T00:00:00Z'))).toBe(false);
  });

  it('stops serving immediately when a payment fails', () => {
    const sub = Subscription.create({
      userId: 'u1',
      tier: Tier.of('basic'),
      billingCycle: 'monthly',
      autoRenew: true,
    });

    sub.markPaymentFailed();

    expect(sub.status).toBe('inactive');
    expect(sub.hasQuota()).toBe(false);
  });

  it('prices a yearly cycle at a 20% discount on twelve months', () => {
    const sub = Subscription.create({
      userId: 'u1',
      tier: Tier.of('pro'),
      billingCycle: 'yearly',
      autoRenew: true,
    });

    expect(sub.toSnapshot().price).toBeCloseTo(29.99 * 12 * 0.8, 2);
  });
});
