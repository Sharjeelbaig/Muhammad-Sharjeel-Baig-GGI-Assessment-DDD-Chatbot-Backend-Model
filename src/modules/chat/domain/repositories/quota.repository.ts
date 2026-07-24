import { ChatInteraction } from '../entities/chat-interaction';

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
  { source: 'free'; period: string } | { source: 'subscription'; subscriptionId: string };

export interface AtomicChatEntry {
  userId: string;
  period: string;
  interaction: ChatInteraction;
}

/**
 * Port: quota deduction, interaction persistence, and the audit ledger are one
 * atomic unit. The adapter owns the transaction and locking strategy.
 */
export interface QuotaRepository {
  /**
   * Decide and deduct one message, then persist the interaction and ledger in
   * the same transaction. Returns null without writing anything when the user
   * has no quota left.
   */
  consumeAndRecord(entry: AtomicChatEntry): Promise<QuotaConsumption | null>;
}
