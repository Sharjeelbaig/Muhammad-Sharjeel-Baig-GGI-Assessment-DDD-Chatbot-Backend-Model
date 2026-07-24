import { z } from 'zod';

export const CreateSubscriptionDto = z
  .object({
    tier: z.enum(['basic', 'pro', 'enterprise']),
    billingCycle: z.enum(['monthly', 'yearly']),
    autoRenew: z.boolean(),
  })
  .strict(); // no userId, no price, no remainingMessages — those are ours to decide
export type CreateSubscriptionDto = z.infer<typeof CreateSubscriptionDto>;

/** Only auto-renew is mutable through the API. */
export const PatchSubscriptionDto = z.object({ autoRenew: z.boolean() }).strict();
export type PatchSubscriptionDto = z.infer<typeof PatchSubscriptionDto>;

export const ListQueryDto = z.object({ userId: z.string().uuid().optional() }).strict();
