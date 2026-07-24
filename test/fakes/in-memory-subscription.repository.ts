import { SubscriptionRepository } from '../../src/modules/subscriptions/domain/repositories/subscription.repository';
import { Subscription } from '../../src/modules/subscriptions/domain/entities/subscription';

/**
 * Same port, no Prisma — this is what lets domain tests run without a database.
 * The methods are synchronous under the hood, so they return resolved promises
 * rather than being `async` for its own sake.
 */
export class InMemorySubscriptionRepository implements SubscriptionRepository {
  private store = new Map<string, Subscription>();

  save(s: Subscription): Promise<void> {
    this.store.set(s.id, s);
    return Promise.resolve();
  }
  findById(id: string): Promise<Subscription | null> {
    return Promise.resolve(this.store.get(id) ?? null);
  }
  findByUser(userId: string): Promise<Subscription[]> {
    return Promise.resolve([...this.store.values()].filter((s) => s.userId === userId));
  }
  async findActiveWithQuota(userId: string): Promise<Subscription[]> {
    return (await this.findByUser(userId)).filter((s) => s.hasQuota());
  }
  findDueForRenewal(now: Date): Promise<Subscription[]> {
    return Promise.resolve([...this.store.values()].filter((s) => s.renewalDate <= now));
  }
}
