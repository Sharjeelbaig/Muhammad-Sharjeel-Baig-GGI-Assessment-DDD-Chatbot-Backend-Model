import { RequestHandler } from 'express';
import { newRequestId, runWithContext } from '../logging/context';

export const requestContext: RequestHandler = (req, res, next) => {
  const requestId = (req.header('x-request-id') ?? newRequestId()).slice(0, 200);
  res.setHeader('x-request-id', requestId);
  runWithContext({ requestId }, () => next());
};
