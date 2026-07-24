import { Subscription } from '../entities/subscription';

/**
 * Port: the domain declares what it needs from storage. No Prisma, no SQL —
 * only domain entities cross this boundary.
 */
export interface SubscriptionRepository {
  save(sub: Subscription): Promise<void>;
  findById(id: string): Promise<Subscription | null>;
  findByUser(userId: string): Promise<Subscription[]>;
  /** Active bundles that still have quota, for the chat quota check. */
  findActiveWithQuota(userId: string): Promise<Subscription[]>;
  /** Subscriptions the billing job should process now. */
  findDueForRenewal(now: Date): Promise<Subscription[]>;
}
