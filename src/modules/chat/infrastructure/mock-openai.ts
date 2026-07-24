export interface AiCompletion {
  answer: string;
  tokensUsed: number;
}

/**
 * Port for the model provider. The use case depends on this, not on any SDK, so
 * a real OpenAI client can be dropped in without touching business logic.
 */
export interface AiClient {
  complete(question: string): Promise<AiCompletion>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const rand = (min: number, max: number): number =>
  Math.floor(Math.random() * (max - min + 1)) + min;

/**
 * Stand-in for the OpenAI API. The latency is simulated on purpose: it is what
 * makes the quota race in `PrismaQuotaRepository` observable, because ten
 * concurrent requests really are in flight at the same time.
 */
export class MockOpenAiClient implements AiClient {
  async complete(question: string): Promise<AiCompletion> {
    await sleep(rand(200, 1200));
    const tokensUsed = Math.ceil(question.length / 4) + rand(50, 300);
    return { answer: `Mocked answer to: "${question.slice(0, 80)}"`, tokensUsed };
  }
}
