import { RequestHandler } from 'express';
import { ZodType } from 'zod';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';

/**
 * Parses the body against a schema and replaces it with the typed result.
 *
 * Every DTO is `.strict()`, so unknown keys are an error rather than being
 * silently dropped. That is the anti mass-assignment control: a client cannot
 * smuggle `role` or `remainingMessages` past the boundary.
 */
export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return next(
        new AppError(ErrorCode.VALIDATION_ERROR, 'Invalid request body', {
          issues: result.error.issues.map((i) => ({ path: i.path, message: i.message })),
        }),
      );
    }
    req.body = result.data;
    next();
  };
}
