import { ChatInteraction } from '../entities/chat-interaction';

export interface ChatRepository {
  save(interaction: ChatInteraction): Promise<void>;
  findByUser(
    userId: string,
    page: { limit: number; offset: number },
  ): Promise<ChatInteraction[]>;
}
