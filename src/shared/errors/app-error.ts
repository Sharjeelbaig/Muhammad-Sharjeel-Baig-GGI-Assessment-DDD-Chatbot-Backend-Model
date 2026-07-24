import { ErrorCode } from './error-codes';

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ForbiddenError extends AppError {
  constructor(msg = 'Forbidden', details?: Record<string, unknown>) {
    super(ErrorCode.FORBIDDEN, msg, details);
  }
}
export class NotFoundError extends AppError {
  constructor(msg = 'Not found', details?: Record<string, unknown>) {
    super(ErrorCode.NOT_FOUND, msg, details);
  }
}
export class QuotaExceededError extends AppError {
  constructor(details?: Record<string, unknown>) {
    super(ErrorCode.QUOTA_EXCEEDED, 'No free or subscription quota remaining', details);
  }
}
