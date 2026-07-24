import { z } from 'zod';

/**
 * `.strict()` is the anti mass-assignment control: an unknown key is a 400
 * rather than being quietly dropped, so a client cannot smuggle extra fields
 * toward the entity.
 */
export const AskQuestionDto = z.object({ question: z.string().min(1).max(4000) }).strict();
export type AskQuestionDto = z.infer<typeof AskQuestionDto>;

export const HistoryQueryDto = z
  .object({
    userId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();
export type HistoryQueryDto = z.infer<typeof HistoryQueryDto>;
