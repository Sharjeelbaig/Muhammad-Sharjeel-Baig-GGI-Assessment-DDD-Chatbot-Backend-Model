import { QuotaDecision } from '../services/quota.service';

/**
 * Port: the transaction is an implementation detail hidden behind this method.
 * The domain only asks for "one atomic deduction"; the adapter (Lesson 08) picks
 * the locking strategy.
 */
export interface QuotaRepository {
  /**
   * Atomically: load the user's free-usage + active bundles, decide + deduct one
   * message inside a single DB transaction with row locks, and return which source
   * paid. Returns null if no quota anywhere.
   */
  consumeOne(userId: string, period: string): Promise<QuotaDecision | null>;
}
