import { newId } from '../../../../shared/domain/id';
import { Tier } from './tier';
import { BillingCycle, BillingPeriod } from './billing-period';

export type SubStatus = 'active' | 'inactive' | 'cancelled';

export interface SubscriptionProps {
  id: string;
  userId: string;
  tier: Tier;
  billingCycle: BillingCycle;
  autoRenew: boolean;
  status: SubStatus;
  remainingMessages: number | null; // null = unlimited
  price: number;
  startDate: Date;
  endDate: Date;
  renewalDate: Date;
}

export class Subscription {
  private constructor(private props: SubscriptionProps) {}

  /** Factory: create a fresh subscription for a user. */
  static create(input: {
    userId: string;
    tier: Tier;
    billingCycle: BillingCycle;
    autoRenew: boolean;
    now?: Date;
  }): Subscription {
    const now = input.now ?? new Date();
    const period = BillingPeriod.from(now, input.billingCycle);
    return new Subscription({
      id: newId(),
      userId: input.userId,
      tier: input.tier,
      billingCycle: input.billingCycle,
      autoRenew: input.autoRenew,
      status: 'active',
      remainingMessages: input.tier.maxMessages, // null for enterprise
      price: input.tier.priceFor(input.billingCycle),
      startDate: period.start,
      endDate: period.end,
      renewalDate: period.end,
    });
  }

  /** Rehydrate from persistence (used by the repository). */
  static rehydrate(props: SubscriptionProps): Subscription {
    return new Subscription(props);
  }

  // ---- queries ----
  get id() {
    return this.props.id;
  }
  get userId() {
    return this.props.userId;
  }
  get status() {
    return this.props.status;
  }
  get remainingMessages() {
    return this.props.remainingMessages;
  }
  get renewalDate() {
    return this.props.renewalDate;
  }
  get autoRenew() {
    return this.props.autoRenew;
  }
  get startDate() {
    return this.props.startDate;
  }

  isUnlimited(): boolean {
    return this.props.remainingMessages === null;
  }

  /** Can this bundle cover one more message right now? */
  hasQuota(): boolean {
    return (
      this.props.status === 'active' && (this.isUnlimited() || this.props.remainingMessages! > 0)
    );
  }

  // ---- behavior (invariants live here) ----

  /** Deduct one message. Throws if it can't — callers must check hasQuota() first. */
  consumeOne(): void {
    if (!this.hasQuota()) throw new Error('no quota on this subscription');
    if (!this.isUnlimited()) this.props.remainingMessages! -= 1;
  }

  setAutoRenew(value: boolean): void {
    this.props.autoRenew = value;
  }

  /** Successful renewal: advance the period and refill quota. */
  renew(now: Date): void {
    const period = BillingPeriod.from(now, this.props.billingCycle);
    this.props.startDate = period.start;
    this.props.endDate = period.end;
    this.props.renewalDate = period.end;
    this.props.remainingMessages = this.props.tier.maxMessages;
    this.props.status = 'active';
  }

  /** Payment failed → out of service, quota not refilled. */
  markPaymentFailed(): void {
    this.props.status = 'inactive';
  }

  /** Cancel: ends the current cycle, prevents future renewals, keeps all history. */
  cancel(): void {
    this.props.autoRenew = false;
    this.props.status = 'cancelled';
  }

  toSnapshot(): Readonly<SubscriptionProps> {
    return { ...this.props };
  }
}
