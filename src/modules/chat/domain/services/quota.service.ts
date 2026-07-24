import { Subscription } from '../../../subscriptions/domain/entities/subscription';
import { MonthlyFreeUsage } from '../entities/monthly-free-usage';

export type QuotaDecision =
  { source: 'free' } | { source: 'subscription'; subscription: Subscription };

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
