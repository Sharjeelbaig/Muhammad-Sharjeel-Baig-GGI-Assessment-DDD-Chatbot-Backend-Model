export type BillingCycle = 'monthly' | 'yearly';

export class BillingPeriod {
  private constructor(
    readonly start: Date,
    readonly end: Date,
  ) {}

  static from(start: Date, cycle: BillingCycle): BillingPeriod {
    const end = new Date(start);
    if (cycle === 'monthly') end.setMonth(end.getMonth() + 1);
    else end.setFullYear(end.getFullYear() + 1);
    return new BillingPeriod(start, end);
  }

  contains(at: Date): boolean {
    return at >= this.start && at < this.end;
  }
}
