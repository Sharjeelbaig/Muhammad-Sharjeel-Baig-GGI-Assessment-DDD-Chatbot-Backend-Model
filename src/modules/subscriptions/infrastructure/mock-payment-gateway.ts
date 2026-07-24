import { env } from '../../../config/env';

export interface PaymentResult {
  success: boolean;
  reason?: string;
}

/** Port for the payment provider — a real PSP would implement the same shape. */
export interface PaymentGateway {
  charge(amount: number): Promise<PaymentResult>;
}

/**
 * Simulated payments. The failure rate is configuration rather than a hard-coded
 * constant, so tests can pin it to 0 or 1 and assert the lifecycle deterministically
 * instead of fighting randomness.
 */
export class MockPaymentGateway implements PaymentGateway {
  charge(_amount: number): Promise<PaymentResult> {
    const failed = Math.random() < env.PAYMENT_FAILURE_RATE;
    return Promise.resolve(
      failed ? { success: false, reason: 'simulated_random_failure' } : { success: true },
    );
  }
}
