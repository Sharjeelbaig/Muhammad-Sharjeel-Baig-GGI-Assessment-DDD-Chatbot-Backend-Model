import { Router } from 'express';
import { prisma } from './shared/db/prisma';
import { PrismaSubscriptionRepository } from './modules/subscriptions/repositories/prisma-subscription.repository';
import { PrismaChatRepository } from './modules/chat/repositories/prisma-chat.repository';
import { PrismaQuotaRepository } from './modules/chat/repositories/prisma-quota.repository';
import { PrismaUserRepository } from './modules/users/repositories/prisma-user.repository';
import { MockOpenAiClient } from './modules/chat/infrastructure/mock-openai';
import { AskQuestion } from './modules/chat/application/ask-question';
import { chatRouter } from './modules/chat/controllers/chat.router';

/**
 * The composition root: the single place that knows about concrete adapters.
 * Everything else depends on the ports declared in `modules/*\/domain/`, which
 * is what lets the tests build this same shape with in-memory fakes.
 */
export function buildContainer() {
  // adapters
  const subscriptions = new PrismaSubscriptionRepository(prisma);
  const chats = new PrismaChatRepository(prisma);
  const quota = new PrismaQuotaRepository(prisma);
  const users = new PrismaUserRepository(prisma);
  const ai = new MockOpenAiClient();

  // use cases — ports wired into them here, never resolved at call time
  const askQuestion = new AskQuestion(quota, chats, ai);

  const routers: { chat: Router } = {
    chat: chatRouter({ askQuestion, chats }),
  };

  return { subscriptions, chats, quota, users, ai, askQuestion, routers };
}

export type Container = ReturnType<typeof buildContainer>;
