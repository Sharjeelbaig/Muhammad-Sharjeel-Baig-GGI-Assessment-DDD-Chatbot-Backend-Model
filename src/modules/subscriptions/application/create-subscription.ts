import { Actor } from '../../../shared/domain/actor';
import { SubscriptionRepository } from '../domain/repositories/subscription.repository';
import { Subscription, SubscriptionProps } from '../domain/entities/subscription';
import { Tier, TierName } from '../domain/entities/tier';
import { BillingCycle } from '../domain/entities/billing-period';

export interface CreateSubscriptionInput {
  tier: TierName;
  billingCycle: BillingCycle;
  autoRenew: boolean;
}

export class CreateSubscription {
  constructor(private readonly repo: SubscriptionRepository) {}

  async execute(
    actor: Actor,
    input: CreateSubscriptionInput,
  ): Promise<Readonly<SubscriptionProps>> {
    const sub = Subscription.create({
      // The owner is always the authenticated caller. Even if a client sends a
      // userId it is ignored here, on top of being rejected by the strict DTO —
      // that is the mass-assignment hole closed at the use-case boundary.
      userId: actor.id,
      tier: Tier.of(input.tier),
      billingCycle: input.billingCycle,
      autoRenew: input.autoRenew,
    });

    await this.repo.save(sub);
    return sub.toSnapshot();
  }
}
