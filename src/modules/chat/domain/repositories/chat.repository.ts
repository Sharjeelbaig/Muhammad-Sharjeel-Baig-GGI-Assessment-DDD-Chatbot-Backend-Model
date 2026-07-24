import { ChatInteraction } from '../entities/chat-interaction';

export interface ChatRepository {
  findByUser(userId: string, page: { limit: number; offset: number }): Promise<ChatInteraction[]>;
}
