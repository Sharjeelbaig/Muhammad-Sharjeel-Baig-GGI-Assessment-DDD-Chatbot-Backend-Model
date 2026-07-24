import { Actor } from '../../../shared/domain/actor';
import { assertOwnerOrAdmin } from '../../../shared/domain/policies/ownership.policy';
import { NotFoundError } from '../../../shared/errors/app-error';
import { SubscriptionRepository } from '../domain/repositories/subscription.repository';
import { Subscription, SubscriptionProps } from '../domain/entities/subscription';

/**
 * Loads a bundle and checks the caller may touch it.
 *
 * Ownership is re-checked here rather than trusted from the route, so the rule
 * holds no matter which controller (or job) reaches this code.
 */
async function loadOwned(
  repo: SubscriptionRepository,
  actor: Actor,
  id: string,
): Promise<Subscription> {
  const sub = await repo.findById(id);
  if (!sub) throw new NotFoundError('Subscription not found');
  assertOwnerOrAdmin(actor, sub.userId);
  return sub;
}

export class CancelSubscription {
  constructor(private readonly repo: SubscriptionRepository) {}

  async execute(actor: Actor, id: string): Promise<Readonly<SubscriptionProps>> {
    const sub = await loadOwned(this.repo, actor, id);
    // A status transition, never a delete: chat interactions, ledger rows and
    // payment attempts all stay exactly as they were.
    sub.cancel();
    await this.repo.save(sub);
    return sub.toSnapshot();
  }
}

export class SetAutoRenew {
  constructor(private readonly repo: SubscriptionRepository) {}

  async execute(actor: Actor, id: string, value: boolean): Promise<Readonly<SubscriptionProps>> {
    const sub = await loadOwned(this.repo, actor, id);
    sub.setAutoRenew(value);
    await this.repo.save(sub);
    return sub.toSnapshot();
  }
}

export class GetSubscription {
  constructor(private readonly repo: SubscriptionRepository) {}

  async execute(actor: Actor, id: string): Promise<Readonly<SubscriptionProps>> {
    const sub = await loadOwned(this.repo, actor, id);
    return sub.toSnapshot();
  }
}

export class ListSubscriptions {
  constructor(private readonly repo: SubscriptionRepository) {}

  async execute(actor: Actor, targetUserId: string): Promise<Readonly<SubscriptionProps>[]> {
    assertOwnerOrAdmin(actor, targetUserId);
    const subs = await this.repo.findByUser(targetUserId);
    return subs.map((s) => s.toSnapshot());
  }
}
