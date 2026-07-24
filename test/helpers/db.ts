import { prisma } from '../../src/shared/db/prisma';

/**
 * Integration tests share one Postgres, so each suite starts from a known state.
 * Order matters — children before parents.
 */
export async function resetDatabase(): Promise<void> {
  await prisma.quotaLedger.deleteMany();
  await prisma.chatInteraction.deleteMany();
  await prisma.paymentAttempt.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.monthlyFreeUsage.deleteMany();
  await prisma.user.deleteMany();
}

export async function disconnect(): Promise<void> {
  await prisma.$disconnect();
}

export { prisma };
