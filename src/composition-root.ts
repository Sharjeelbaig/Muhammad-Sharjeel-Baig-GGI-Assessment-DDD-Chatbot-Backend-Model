import { prisma } from './shared/db/prisma';
import { PrismaSubscriptionRepository } from './modules/subscriptions/infrastructure/prisma-subscription.repository';
import { PrismaChatRepository } from './modules/chat/infrastructure/prisma-chat.repository';
import { PrismaUserRepository } from './modules/users/infrastructure/prisma-user.repository';
// Lesson 08: import { PrismaQuotaRepository } from './modules/chat/infrastructure/prisma-quota.repository';
// Lesson 08: import { MockOpenAiClient } from './modules/chat/infrastructure/mock-openai';
// Lesson 09: import { MockPaymentGateway } from './modules/subscriptions/infrastructure/mock-payment-gateway';
// ...use cases imported here...

/**
 * The composition root: the single place that knows about concrete adapters.
 * Everything else depends on the ports in `modules/*\/domain/`, so tests can build
 * the same shape with in-memory fakes and no database.
 */
export function buildContainer() {
  // adapters
  const subscriptions = new PrismaSubscriptionRepository(prisma);
  const chats = new PrismaChatRepository(prisma);
  const users = new PrismaUserRepository(prisma);
  // const quota = new PrismaQuotaRepository(prisma);   // Lesson 08
  // const ai = new MockOpenAiClient();                 // Lesson 08
  // const payments = new MockPaymentGateway();         // Lesson 09

  // use cases (built in later lessons) — wire ports into them here
  // const askQuestion = new AskQuestion(quota, chats, ai);
  // const createSubscription = new CreateSubscription(subscriptions);
  // ...

  return { subscriptions, chats, users /*, quota, ai, payments, askQuestion, ... */ };
}

export type Container = ReturnType<typeof buildContainer>;
