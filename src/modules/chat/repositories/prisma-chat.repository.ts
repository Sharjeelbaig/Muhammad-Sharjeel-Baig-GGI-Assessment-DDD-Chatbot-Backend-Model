import { PrismaClient, Prisma } from '@prisma/client';
import { ChatRepository } from '../domain/repositories/chat.repository';
import { ChatInteraction } from '../domain/entities/chat-interaction';

type Row = Prisma.ChatInteractionGetPayload<object>;

function toDomain(r: Row): ChatInteraction {
  return ChatInteraction.rehydrate({
    id: r.id,
    userId: r.userId,
    question: r.question,
    answer: r.answer,
    tokenUsage: r.tokenUsage,
    requestId: r.requestId,
    createdAt: r.createdAt,
  });
}

export class PrismaChatRepository implements ChatRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findByUser(
    userId: string,
    page: { limit: number; offset: number },
  ): Promise<ChatInteraction[]> {
    const rows = await this.prisma.chatInteraction.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: page.limit,
      skip: page.offset,
    });
    return rows.map(toDomain);
  }
}
