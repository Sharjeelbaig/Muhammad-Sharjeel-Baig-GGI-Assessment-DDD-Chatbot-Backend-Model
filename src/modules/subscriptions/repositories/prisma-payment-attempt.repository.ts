import { PrismaClient } from '@prisma/client';
import {
  PaymentAttemptRecord,
  PaymentAttemptRepository,
} from '../domain/repositories/payment-attempt.repository';

export class PrismaPaymentAttemptRepository implements PaymentAttemptRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async record(attempt: PaymentAttemptRecord): Promise<void> {
    await this.prisma.paymentAttempt.create({
      data: {
        subscriptionId: attempt.subscriptionId,
        amount: attempt.amount,
        status: attempt.status,
        reason: attempt.reason ?? null,
      },
    });
  }
}
