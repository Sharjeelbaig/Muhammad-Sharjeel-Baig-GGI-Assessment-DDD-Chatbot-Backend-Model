export type TierName = 'basic' | 'pro' | 'enterprise';

interface TierSpec {
  readonly name: TierName;
  readonly maxMessages: number | null; // null = unlimited
  readonly monthlyPrice: number;
}

const SPECS: Record<TierName, TierSpec> = {
  basic: { name: 'basic', maxMessages: 10, monthlyPrice: 9.99 },
  pro: { name: 'pro', maxMessages: 100, monthlyPrice: 29.99 },
  enterprise: { name: 'enterprise', maxMessages: null, monthlyPrice: 199.99 },
};

export class Tier {
  private constructor(private readonly spec: TierSpec) {}

  static of(name: TierName): Tier {
    return new Tier(SPECS[name]);
  }

  get name(): TierName {
    return this.spec.name;
  }
  get maxMessages(): number | null {
    return this.spec.maxMessages;
  }
  get isUnlimited(): boolean {
    return this.spec.maxMessages === null;
  }

  priceFor(cycle: 'monthly' | 'yearly'): number {
    const monthly = this.spec.monthlyPrice;
    return cycle === 'monthly' ? monthly : Number((monthly * 12 * 0.8).toFixed(2)); // 20% yearly discount
  }
}
