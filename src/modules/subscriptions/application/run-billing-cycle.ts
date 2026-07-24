import { SubscriptionRepository } from '../domain/repositories/subscription.repository';
import { PaymentAttemptRepository } from '../domain/repositories/payment-attempt.repository';
import { PaymentGateway } from '../infrastructure/mock-payment-gateway';
import { logger } from '../../../shared/logging/logger';

export interface BillingCycleResult {
  renewed: number;
  failed: number;
  skipped: number;
}

/**
 * Orchestration only. Every lifecycle rule — advance the period, refill quota,
 * go inactive on failure — lives on the Subscription entity, so this job cannot
 * put a bundle into an inconsistent state.
 */
export class RunBillingCycle {
  constructor(
    private readonly subs: SubscriptionRepository,
    private readonly payments: PaymentGateway,
    private readonly attempts: PaymentAttemptRepository,
  ) {}

  async execute(now: Date = new Date()): Promise<BillingCycleResult> {
    const due = await this.subs.findDueForRenewal(now);
    const result: BillingCycleResult = { renewed: 0, failed: 0, skipped: 0 };

    for (const sub of due) {
      // Auto-renew off (including anything the user cancelled) simply lapses at
      // the end of its cycle. History is untouched.
      if (!sub.autoRenew) {
        result.skipped += 1;
        continue;
      }

      const snapshot = sub.toSnapshot();
      const payment = await this.payments.charge(snapshot.price);

      await this.attempts.record({
        subscriptionId: snapshot.id,
        amount: snapshot.price,
        status: payment.success ? 'success' : 'failed',
        ...(payment.reason ? { reason: payment.reason } : {}),
      });

      if (payment.success) {
        sub.renew(now);
        result.renewed += 1;
      } else {
        sub.markPaymentFailed();
        result.failed += 1;
      }

      await this.subs.save(sub);
    }

    logger.info(result, 'billing_cycle_complete');
    return result;
  }
}
