import { PrismaClient, Prisma } from '@prisma/client';
import { SubscriptionRepository } from '../domain/repositories/subscription.repository';
import { Subscription } from '../domain/entities/subscription';
import { Tier } from '../domain/entities/tier';

// --- the mapper: persistence row <-> domain entity (the seam from Lesson 03) ---
// Prisma's generated enums are the same string-literal unions as the domain's
// (TierName / BillingCycle / SubStatus), so no casts are needed — and a schema
// drift would surface here as a compile error.
type Row = Prisma.SubscriptionGetPayload<object>;

function toDomain(r: Row): Subscription {
  return Subscription.rehydrate({
    id: r.id,
    userId: r.userId,
    tier: Tier.of(r.tier),
    billingCycle: r.billingCycle,
    autoRenew: r.autoRenew,
    status: r.status,
    remainingMessages: r.remainingMessages,
    price: Number(r.price),
    startDate: r.startDate,
    endDate: r.endDate,
    renewalDate: r.renewalDate,
  });
}

export class PrismaSubscriptionRepository implements SubscriptionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async save(sub: Subscription): Promise<void> {
    const s = sub.toSnapshot();
    await this.prisma.subscription.upsert({
      where: { id: s.id },
      create: {
        id: s.id,
        userId: s.userId,
        tier: s.tier.name,
        maxMessages: s.tier.maxMessages,
        remainingMessages: s.remainingMessages,
        price: s.price,
        billingCycle: s.billingCycle,
        autoRenew: s.autoRenew,
        status: s.status,
        startDate: s.startDate,
        endDate: s.endDate,
        renewalDate: s.renewalDate,
      },
      update: {
        remainingMessages: s.remainingMessages,
        autoRenew: s.autoRenew,
        status: s.status,
        startDate: s.startDate,
        endDate: s.endDate,
        renewalDate: s.renewalDate,
      },
    });
  }

  async findById(id: string): Promise<Subscription | null> {
    const r = await this.prisma.subscription.findUnique({ where: { id } });
    return r ? toDomain(r) : null;
  }

  async findByUser(userId: string): Promise<Subscription[]> {
    const rows = await this.prisma.subscription.findMany({ where: { userId } });
    return rows.map(toDomain);
  }

  /**
   * Mirrors `Subscription.hasQuota()`: `cancelled` bundles keep serving until
   * `endDate`, `inactive` (payment failed) ones never do. Keep the two in step —
   * if this predicate and the entity disagree, the in-memory fake and the real
   * database will give different answers for the same user.
   */
  async findActiveWithQuota(userId: string): Promise<Subscription[]> {
    const rows = await this.prisma.subscription.findMany({
      where: {
        userId,
        status: { in: ['active', 'cancelled'] },
        endDate: { gt: new Date() },
        OR: [{ remainingMessages: null }, { remainingMessages: { gt: 0 } }],
      },
      orderBy: [{ startDate: 'desc' }, { renewalDate: 'desc' }],
    });
    return rows.map(toDomain);
  }

  async findDueForRenewal(now: Date): Promise<Subscription[]> {
    const rows = await this.prisma.subscription.findMany({
      where: { status: 'active', renewalDate: { lte: now } },
    });
    return rows.map(toDomain);
  }
}
