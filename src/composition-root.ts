import { Router } from 'express';
import { prisma } from './shared/db/prisma';
import { PrismaSubscriptionRepository } from './modules/subscriptions/repositories/prisma-subscription.repository';
import { PrismaPaymentAttemptRepository } from './modules/subscriptions/repositories/prisma-payment-attempt.repository';
import { PrismaChatRepository } from './modules/chat/repositories/prisma-chat.repository';
import { PrismaQuotaRepository } from './modules/chat/repositories/prisma-quota.repository';
import { PrismaUserRepository } from './modules/users/repositories/prisma-user.repository';
import { MockOpenAiClient } from './modules/chat/infrastructure/mock-openai';
import { MockPaymentGateway } from './modules/subscriptions/infrastructure/mock-payment-gateway';
import { AskQuestion } from './modules/chat/application/ask-question';
import { CreateSubscription } from './modules/subscriptions/application/create-subscription';
import {
  CancelSubscription,
  GetSubscription,
  ListSubscriptions,
  SetAutoRenew,
} from './modules/subscriptions/application/manage-subscription';
import { RunBillingCycle } from './modules/subscriptions/application/run-billing-cycle';
import { chatRouter } from './modules/chat/controllers/chat.router';
import { subscriptionRouter } from './modules/subscriptions/controllers/subscription.router';
import { metricsRouter } from './observability/metrics.router';

/**
 * The composition root: the single place that knows about concrete adapters.
 * Everything else depends on the ports declared in `modules/*\/domain/`, which
 * is what lets tests build this same shape with in-memory fakes.
 */
export function buildContainer() {
  // adapters
  const subscriptions = new PrismaSubscriptionRepository(prisma);
  const paymentAttempts = new PrismaPaymentAttemptRepository(prisma);
  const chats = new PrismaChatRepository(prisma);
  const quota = new PrismaQuotaRepository(prisma);
  const users = new PrismaUserRepository(prisma);
  const ai = new MockOpenAiClient();
  const payments = new MockPaymentGateway();

  // use cases — ports are injected here, never resolved at call time
  const askQuestion = new AskQuestion(quota, chats, ai);
  const createSubscription = new CreateSubscription(subscriptions);
  const cancelSubscription = new CancelSubscription(subscriptions);
  const setAutoRenew = new SetAutoRenew(subscriptions);
  const getSubscription = new GetSubscription(subscriptions);
  const listSubscriptions = new ListSubscriptions(subscriptions);
  const runBillingCycle = new RunBillingCycle(subscriptions, payments, paymentAttempts);

  const routers: { chat: Router; subscriptions: Router; metrics: Router } = {
    chat: chatRouter({ askQuestion, chats }),
    subscriptions: subscriptionRouter({
      createSubscription,
      cancelSubscription,
      setAutoRenew,
      getSubscription,
      listSubscriptions,
    }),
    metrics: metricsRouter(),
  };

  return {
    subscriptions,
    paymentAttempts,
    chats,
    quota,
    users,
    ai,
    payments,
    askQuestion,
    createSubscription,
    cancelSubscription,
    setAutoRenew,
    getSubscription,
    listSubscriptions,
    runBillingCycle,
    routers,
  };
}

export type Container = ReturnType<typeof buildContainer>;
