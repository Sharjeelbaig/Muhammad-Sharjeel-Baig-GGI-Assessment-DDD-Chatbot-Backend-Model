export class MonthlyFreeUsage {
  static readonly FREE_LIMIT = 3;

  constructor(
    readonly userId: string,
    readonly period: string, // "YYYY-MM"
    private used: number,
  ) {}

  get usedCount(): number {
    return this.used;
  }
  hasFree(): boolean {
    return this.used < MonthlyFreeUsage.FREE_LIMIT;
  }
  consumeOne(): void {
    if (!this.hasFree()) throw new Error('free quota exhausted');
    this.used += 1;
  }

  static periodOf(date: Date): string {
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }
}
