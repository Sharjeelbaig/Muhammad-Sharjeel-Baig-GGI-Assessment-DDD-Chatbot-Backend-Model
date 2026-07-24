import { Router } from 'express';
import { requireRole } from '../shared/security/rbac';
import { ok } from '../shared/http/response';
import { prisma } from '../shared/db/prisma';

/**
 * Operational snapshot of usage and subscriptions.
 *
 * Admin-only: it reports system-wide counts, which is exactly the kind of
 * aggregate a regular user has no business seeing.
 */
export function metricsRouter(): Router {
  const r = Router();

  r.get('/metrics', requireRole('admin'), (_req, res, next) => {
    void (async () => {
      const startOfDay = new Date();
      startOfDay.setUTCHours(0, 0, 0, 0);

      const [users, activeSubs, byTier, messagesToday, totalMessages, payments, freeUsage] =
        await Promise.all([
          prisma.user.count(),
          prisma.subscription.count({ where: { status: 'active' } }),
          prisma.subscription.groupBy({
            by: ['tier'],
            where: { status: 'active' },
            _count: { _all: true },
          }),
          prisma.chatInteraction.count({ where: { createdAt: { gte: startOfDay } } }),
          prisma.chatInteraction.count(),
          prisma.paymentAttempt.groupBy({ by: ['status'], _count: { _all: true } }),
          prisma.quotaLedger.groupBy({ by: ['source'], _count: { _all: true } }),
        ]);

      const succeeded = payments.find((p) => p.status === 'success')?._count._all ?? 0;
      const failed = payments.find((p) => p.status === 'failed')?._count._all ?? 0;
      const attempted = succeeded + failed;

      ok(res, {
        users: { total: users },
        subscriptions: {
          active: activeSubs,
          byTier: Object.fromEntries(byTier.map((t) => [t.tier, t._count._all])),
        },
        usage: {
          messagesToday,
          messagesTotal: totalMessages,
          bySource: Object.fromEntries(freeUsage.map((s) => [s.source, s._count._all])),
        },
        billing: {
          attempts: attempted,
          paymentSuccessRate: attempted ? Number((succeeded / attempted).toFixed(2)) : null,
        },
      });
    })().catch(next);
  });

  return r;
}
