import { newId } from '../../../shared/domain/id';

export class ChatInteraction {
  private constructor(
    readonly id: string,
    readonly userId: string,
    readonly question: string,
    readonly answer: string,
    readonly tokenUsage: number,
    readonly requestId: string,
    readonly createdAt: Date,
  ) {}

  static create(input: {
    userId: string;
    question: string;
    answer: string;
    tokenUsage: number;
    requestId: string;
  }): ChatInteraction {
    return new ChatInteraction(
      newId(),
      input.userId,
      input.question,
      input.answer,
      input.tokenUsage,
      input.requestId,
      new Date(),
    );
  }
}
