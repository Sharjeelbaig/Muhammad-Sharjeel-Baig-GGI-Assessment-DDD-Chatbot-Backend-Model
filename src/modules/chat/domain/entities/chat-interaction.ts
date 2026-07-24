import { newId } from '../../../../shared/domain/id';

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

  /** Rehydrate from persistence (used by the repository). */
  static rehydrate(props: {
    id: string;
    userId: string;
    question: string;
    answer: string;
    tokenUsage: number;
    requestId: string;
    createdAt: Date;
  }): ChatInteraction {
    return new ChatInteraction(
      props.id,
      props.userId,
      props.question,
      props.answer,
      props.tokenUsage,
      props.requestId,
      props.createdAt,
    );
  }
}
