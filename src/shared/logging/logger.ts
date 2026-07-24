import pino from 'pino';
import { env } from '../../config/env';
import { getContext } from './context';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : 'info',
  redact: ['req.headers.authorization', 'req.headers.dpop'], // never log credentials
  mixin() {
    const ctx = getContext();
    return { requestId: ctx?.requestId, userId: ctx?.userId };
  },
});
