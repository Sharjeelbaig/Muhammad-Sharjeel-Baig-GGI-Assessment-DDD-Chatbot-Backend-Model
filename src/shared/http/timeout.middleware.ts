import { RequestHandler } from 'express';
import { env } from '../../config/env';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';

/**
 * Global request budget. A handler that hangs (a wedged upstream, a lock we
 * never get) returns 503 rather than holding the connection open forever.
 */
export const requestTimeout: RequestHandler = (_req, res, next) => {
  const timer = setTimeout(() => {
    if (!res.headersSent) {
      next(new AppError(ErrorCode.REQUEST_TIMEOUT, 'Request timed out'));
    }
  }, env.REQUEST_TIMEOUT_MS);

  const clear = () => clearTimeout(timer);
  res.on('finish', clear);
  res.on('close', clear);

  next();
};
