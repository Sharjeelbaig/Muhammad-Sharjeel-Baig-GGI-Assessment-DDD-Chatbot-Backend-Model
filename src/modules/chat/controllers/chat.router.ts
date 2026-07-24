import { Router } from 'express';
import sanitizeHtml from 'sanitize-html';
import { validateBody } from '../../../shared/validation/validate';
import { AskQuestionDto, HistoryQueryDto } from './dto';
import { assertOwnerOrAdmin } from '../../../shared/domain/policies/ownership.policy';
import { chatLimiter } from '../../../shared/http/rate-limit';
import { ok } from '../../../shared/http/response';
import { AppError } from '../../../shared/errors/app-error';
import { ErrorCode } from '../../../shared/errors/error-codes';
import { AskQuestion } from '../application/ask-question';
import { ChatRepository } from '../domain/repositories/chat.repository';

export interface ChatRouterDeps {
  askQuestion: AskQuestion;
  chats: ChatRepository;
}

export function chatRouter(deps: ChatRouterDeps): Router {
  const r = Router();

  r.post('/chat', chatLimiter, validateBody(AskQuestionDto), (req, res, next) => {
    void (async () => {
      try {
        const body = req.body as AskQuestionDto;
        // Strip every tag: the answer is stored and replayed through history, so
        // it must not be able to carry markup back out.
        const question = sanitizeHtml(body.question, { allowedTags: [], allowedAttributes: {} });
        if (!question.trim()) {
          throw new AppError(ErrorCode.VALIDATION_ERROR, 'Question is empty after sanitization');
        }
        ok(res, await deps.askQuestion.execute(req.actor!, question));
      } catch (err) {
        next(err);
      }
    })();
  });

  r.get('/chat/history', (req, res, next) => {
    void (async () => {
      try {
        const query = HistoryQueryDto.safeParse(req.query);
        if (!query.success) {
          throw new AppError(ErrorCode.VALIDATION_ERROR, 'Invalid query parameters');
        }
        const { userId, limit, offset } = query.data;
        const targetUserId = userId ?? req.actor!.id;

        // Domain-level authorization, not just the route guard.
        assertOwnerOrAdmin(req.actor!, targetUserId);

        const items = await deps.chats.findByUser(targetUserId, { limit, offset });
        ok(res, {
          items: items.map((i) => ({
            id: i.id,
            question: i.question,
            answer: i.answer,
            tokenUsage: i.tokenUsage,
            createdAt: i.createdAt,
          })),
          page: { limit, offset },
        });
      } catch (err) {
        next(err);
      }
    })();
  });

  return r;
}
