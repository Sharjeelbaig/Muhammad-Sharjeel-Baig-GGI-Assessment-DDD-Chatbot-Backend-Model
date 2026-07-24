import { ErrorRequestHandler } from 'express';
import { AppError } from '../errors/app-error';
import { ErrorCode, STATUS_FOR } from '../errors/error-codes';
import { logger } from '../logging/logger';
import { getContext } from '../logging/context';

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const requestId = getContext()?.requestId;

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
