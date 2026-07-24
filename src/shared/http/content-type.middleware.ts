import { RequestHandler } from 'express';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';

const BODY_METHODS = ['POST', 'PUT', 'PATCH'];

/**
 * Writes must be JSON. Blocks form-encoded smuggling and keeps the parser
 * surface to exactly one content type.
 */
export const requireJson: RequestHandler = (req, _res, next) => {
  if (BODY_METHODS.includes(req.method)) {
    const contentType = req.header('content-type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return next(
        new AppError(ErrorCode.UNSUPPORTED_MEDIA_TYPE, 'Expected Content-Type: application/json'),
      );
    }
  }
  next();
};
