import { RequestHandler } from 'express';
import { Role } from '../domain/actor';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';

/**
 * Controller-level half of the authorization requirement. The domain-level half
 * is `assertOwnerOrAdmin` in `shared/domain/policies/ownership.policy.ts`, which
 * runs inside the use cases — so a mistake here still can't leak another user's
 * data.
 */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.actor) {
      return next(new AppError(ErrorCode.UNAUTHENTICATED, 'Not authenticated'));
    }
    if (!roles.includes(req.actor.role)) {
      return next(new AppError(ErrorCode.FORBIDDEN, 'Insufficient role'));
    }
    next();
  };
}
