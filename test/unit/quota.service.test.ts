import { QuotaService } from '../../src/modules/chat/domain/services/quota.service';
import { MonthlyFreeUsage } from '../../src/modules/chat/domain/entities/monthly-free-usage';
import { Subscription } from '../../src/modules/subscriptions/domain/entities/subscription';
import { Tier } from '../../src/modules/subscriptions/domain/entities/tier';

const svc = new QuotaService();
const bundle = (tier: 'basic' | 'pro' | 'enterprise', startedOn: string) =>
  Subscription.create({
    userId: 'u1',
    tier: Tier.of(tier),
    billingCycle: 'monthly',
    autoRenew: true,
    now: new Date(startedOn),
  });

describe('QuotaService', () => {
  it('spends the free allowance first', () => {
    const free = new MonthlyFreeUsage('u1', '2026-07', 0);
    expect(svc.decide(free, [])).toEqual({ source: 'free' });
  });

  it('keeps using free quota right up to the limit', () => {
    const free = new MonthlyFreeUsage('u1', '2026-07', MonthlyFreeUsage.FREE_LIMIT - 1);
    expect(svc.decide(free, [])).toEqual({ source: 'free' });
  });

  it('falls through to the most recently started bundle once free is spent', () => {
    const free = new MonthlyFreeUsage('u1', '2026-07', MonthlyFreeUsage.FREE_LIMIT);
    const older = bundle('basic', '2026-07-01');
    const newer = bundle('pro', '2026-07-10');

    // Deliberately passed oldest-last to prove the order comes from the rule,
    // not from however the repository happened to return the rows.
    expect(svc.decide(free, [older, newer])).toEqual({
      source: 'subscription',
      subscription: newer,
    });
  });

  it('skips bundles that have no quota left', () => {
    const free = new MonthlyFreeUsage('u1', '2026-07', MonthlyFreeUsage.FREE_LIMIT);
    const drained = bundle('basic', '2026-07-10');
    for (let i = 0; i < 10; i++) drained.consumeOne();
    const usable = bundle('pro', '2026-07-01');

    expect(svc.decide(free, [drained, usable])).toEqual({
      source: 'subscription',
      subscription: usable,
    });
  });

  it('returns nothing when neither free nor any bundle can pay', () => {
    const free = new MonthlyFreeUsage('u1', '2026-07', MonthlyFreeUsage.FREE_LIMIT);
    expect(svc.decide(free, [])).toBeNull();
  });
});

describe('MonthlyFreeUsage', () => {
  it('derives the period key from the UTC calendar month, so the reset is automatic', () => {
    expect(MonthlyFreeUsage.periodOf(new Date('2026-01-31T23:59:59Z'))).toBe('2026-01');
    expect(MonthlyFreeUsage.periodOf(new Date('2026-02-01T00:00:00Z'))).toBe('2026-02');
  });

  it('refuses to spend more than the free limit', () => {
    const free = new MonthlyFreeUsage('u1', '2026-07', 0);
    for (let i = 0; i < MonthlyFreeUsage.FREE_LIMIT; i++) free.consumeOne();
    expect(free.hasFree()).toBe(false);
    expect(() => free.consumeOne()).toThrow();
  });
});
