export interface PaymentAttemptRecord {
  subscriptionId: string;
  amount: number;
  status: 'success' | 'failed';
  reason?: string;
}

/**
 * Append-only audit of the billing simulation. Nothing here is ever updated or
 * deleted — a failed charge is part of the history the assessment asks us to
 * preserve.
 */
export interface PaymentAttemptRepository {
  record(attempt: PaymentAttemptRecord): Promise<void>;
}
