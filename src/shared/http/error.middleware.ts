import { ErrorRequestHandler } from 'express';
import { AppError } from '../errors/app-error';
import { ErrorCode, STATUS_FOR } from '../errors/error-codes';
import { logger } from '../logging/logger';
import { getContext } from '../logging/context';

/** `express.json()` rejects oversized bodies with this tagged error. */
function isBodyTooLarge(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { type?: string }).type === 'entity.too.large'
  );
}

// Express only recognises this as an error handler because it takes four
// arguments, so `_next` has to stay even though it is never called.
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const requestId = getContext()?.requestId;

  if (isBodyTooLarge(err)) {
    return res.status(STATUS_FOR[ErrorCode.PAYLOAD_TOO_LARGE]).json({
      error: { code: ErrorCode.PAYLOAD_TOO_LARGE, message: 'Request body too large', requestId },
    });
  }

  if (err instanceof AppError) {
    logger.warn({ err, code: err.code }, 'handled_error');
    return res.status(STATUS_FOR[err.code]).json({
      error: { code: err.code, message: err.message, details: err.details, requestId },
    });
  }

  logger.error({ err }, 'unhandled_error'); // full detail to logs only
  return res.status(500).json({
    error: { code: ErrorCode.INTERNAL_ERROR, message: 'Internal server error', requestId },
  });
};
