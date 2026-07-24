import { PrismaClient, Prisma } from '@prisma/client';
import {
  QuotaConsumption,
  QuotaLedgerEntry,
  QuotaRepository,
} from '../domain/repositories/quota.repository';
import { MonthlyFreeUsage } from '../domain/entities/monthly-free-usage';

/**
 * The concurrency-critical piece of the system.
 *
 * If a user with one message left fires ten requests at once, exactly one must
 * succeed. Application-level "read then write" cannot guarantee that, so the
 * whole decision happens inside one transaction and leans on Postgres:
 *
 *  - Free allowance: a single `INSERT ... ON CONFLICT ... WHERE used_count < N`.
 *    The database evaluates the condition atomically, so the third and fourth
 *    concurrent message cannot both win.
 *  - Subscriptions: `SELECT ... FOR UPDATE SKIP LOCKED` takes a row lock on the
 *    chosen bundle. SKIP LOCKED means a parallel request moves to the next
 *    candidate instead of queueing behind us, and the guarded `UPDATE` is a
 *    final backstop against underflow.
 */
export class PrismaQuotaRepository implements QuotaRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async consumeOne(userId: string, period: string): Promise<QuotaConsumption | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const freeLimit = MonthlyFreeUsage.FREE_LIMIT;

        // 1) Free allowance. The WHERE on the DO UPDATE is what makes this safe:
        //    when the row is already at the limit the update matches nothing and
        //    RETURNING yields no rows, so we fall through to subscriptions.
        const free = await tx.$queryRaw<{ used_count: number }[]>(Prisma.sql`
          INSERT INTO "MonthlyFreeUsage" (id, "userId", period, "usedCount")
          VALUES (gen_random_uuid(), ${userId}, ${period}, 1)
          ON CONFLICT ("userId", period)
          DO UPDATE SET "usedCount" = "MonthlyFreeUsage"."usedCount" + 1
          WHERE "MonthlyFreeUsage"."usedCount" < ${freeLimit}
          RETURNING "usedCount" AS used_count
        `);
        if (free.length > 0) return { source: 'free', period };

        // 2) Otherwise the bundle with the latest remaining quota. `cancelled`
        //    is included because cancelling ends the renewal, not the cycle the
        //    user already paid for — the same predicate the domain entity uses.
        const rows = await tx.$queryRaw<{ id: string; remaining_messages: number | null }[]>(
          Prisma.sql`
            SELECT id, "remainingMessages" AS remaining_messages
            FROM "Subscription"
            WHERE "userId" = ${userId}
              AND status IN ('active', 'cancelled')
              AND "endDate" > now()
              AND ("remainingMessages" IS NULL OR "remainingMessages" > 0)
            ORDER BY "startDate" DESC, "renewalDate" DESC, "createdAt" DESC
            FOR UPDATE SKIP LOCKED
            LIMIT 1
          `,
        );

        const picked = rows[0];
        if (!picked) return null; // nothing left anywhere

        if (picked.remaining_messages !== null) {
          const updated = await tx.$executeRaw(Prisma.sql`
            UPDATE "Subscription"
            SET "remainingMessages" = "remainingMessages" - 1
            WHERE id = ${picked.id} AND "remainingMessages" > 0
          `);
          if (updated === 0) return null; // lost the race; nothing was deducted
        }
        // Enterprise bundles carry NULL remaining messages — unlimited, nothing
        // to decrement, but still the source that paid.

        return { source: 'subscription', subscriptionId: picked.id };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  async recordLedger(entry: QuotaLedgerEntry): Promise<void> {
    const { consumption } = entry;
    await this.prisma.quotaLedger.create({
      data: {
        userId: entry.userId,
        chatInteractionId: entry.chatInteractionId,
        source: consumption.source,
        subscriptionId: consumption.source === 'subscription' ? consumption.subscriptionId : null,
        period: consumption.source === 'free' ? consumption.period : null,
      },
    });
  }
}
