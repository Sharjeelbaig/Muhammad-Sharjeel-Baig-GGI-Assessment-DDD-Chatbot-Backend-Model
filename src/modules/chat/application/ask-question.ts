import { Actor } from '../../../shared/domain/actor';
import { QuotaRepository } from '../domain/repositories/quota.repository';
import { ChatRepository } from '../domain/repositories/chat.repository';
import { AiClient } from '../infrastructure/mock-openai';
import { MonthlyFreeUsage } from '../domain/entities/monthly-free-usage';
import { ChatInteraction } from '../domain/entities/chat-interaction';
import { QuotaExceededError } from '../../../shared/errors/app-error';
import { getContext } from '../../../shared/logging/context';

export interface AskQuestionResult {
  interactionId: string;
  answer: string;
  tokensUsed: number;
  quotaSource: 'free' | 'subscription';
}

/**
 * Orchestration only — no business rules, no SQL. Quota selection lives in the
 * domain, the transaction lives in the repository, and generating an answer
 * lives behind the AiClient port.
 */
export class AskQuestion {
  constructor(
    private readonly quota: QuotaRepository,
    private readonly chats: ChatRepository,
    private readonly ai: AiClient,
  ) {}

  async execute(actor: Actor, question: string): Promise<AskQuestionResult> {
    const period = MonthlyFreeUsage.periodOf(new Date());

    // Deduct before generating. The other order would hand out a paid completion
    // to everyone who raced us, because the deduction could still fail.
    const consumption = await this.quota.consumeOne(actor.id, period);
    if (!consumption) {
      throw new QuotaExceededError({ period });
    }

    const { answer, tokensUsed } = await this.ai.complete(question);

    const interaction = ChatInteraction.create({
      userId: actor.id,
      question,
      answer,
      tokenUsage: tokensUsed,
      requestId: getContext()?.requestId ?? 'unknown',
    });
    await this.chats.save(interaction);
    await this.quota.recordLedger({
      userId: actor.id,
      chatInteractionId: interaction.id,
      consumption,
    });

    return {
      interactionId: interaction.id,
      answer,
      tokensUsed,
      quotaSource: consumption.source,
    };
  }
}
