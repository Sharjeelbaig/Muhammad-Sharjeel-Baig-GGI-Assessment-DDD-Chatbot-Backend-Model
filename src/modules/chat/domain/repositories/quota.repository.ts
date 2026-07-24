/**
 * What actually paid for a message.
 *
 * Deliberately not `QuotaDecision` from `quota.service`: the service reasons
 * over whole `Subscription` entities to make a *decision*, while the repository
 * performs the *deduction* inside a transaction and only needs to report which
 * row it debited. Keeping the transaction lean matters — it holds a row lock
 * while it runs.
 */
export type QuotaConsumption =
  | { source: 'free'; period: string }
  | { source: 'subscription'; subscriptionId: string };

export interface QuotaLedgerEntry {
  userId: string;
  chatInteractionId: string;
  consumption: QuotaConsumption;
}

/**
 * Port: the transaction is an implementation detail hidden behind these methods.
 * The domain only asks for "one atomic deduction"; the adapter picks the locking
 * strategy.
 */
export interface QuotaRepository {
  /**
   * Atomically decide and deduct one message — free allowance first, otherwise
   * the active bundle with the latest remaining quota. Returns null when the
   * user has no quota left anywhere.
   */
  consumeOne(userId: string, period: string): Promise<QuotaConsumption | null>;

  /** Audit trail tying an interaction to the quota source that paid for it. */
  recordLedger(entry: QuotaLedgerEntry): Promise<void>;
}
