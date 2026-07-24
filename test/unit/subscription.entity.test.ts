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
    userId: 'u1',
    tier: Tier.of('pro'),
    billingCycle: 'monthly',
    autoRenew: true,
  });
  sub.cancel();
  expect(sub.status).toBe('cancelled');
  expect(sub.autoRenew).toBe(false);
});
