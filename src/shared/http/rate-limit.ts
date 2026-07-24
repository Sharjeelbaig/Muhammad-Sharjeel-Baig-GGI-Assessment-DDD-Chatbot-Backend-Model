import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { Request, Response } from 'express';
import { ErrorCode, STATUS_FOR } from '../errors/error-codes';
import { getContext } from '../logging/context';

/**
 * Per-user once we know who is calling, per-IP before that. Because the key
 * prefers the actor id, the limit follows a user across addresses instead of
 * being sidestepped by switching network.
 *
 * `ipKeyGenerator` normalises IPv6 into a /64 subnet — without it a single
 * client with a v6 prefix could mint effectively unlimited keys.
 */
function keyFor(req: Request): string {
  return req.actor ? `user:${req.actor.id}` : `ip:${ipKeyGenerator(req.ip ?? '')}`;
}

function make(windowMs: number, limit: number) {
  return rateLimit({
    windowMs,
    limit,
    keyGenerator: keyFor,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req: Request, res: Response) =>
      res.status(STATUS_FOR[ErrorCode.RATE_LIMITED]).json({
        error: {
          code: ErrorCode.RATE_LIMITED,
          message: 'Too many requests',
          requestId: getContext()?.requestId,
        },
      }),
  });
}

const MINUTE = 60_000;

/** Auth surfaces are brute-force targets, so they get the tightest budget. */
export const authLimiter = make(MINUTE, 10);
/** Chat costs real money per call, so it sits in the middle. */
export const chatLimiter = make(MINUTE, 20);
export const subscriptionLimiter = make(MINUTE, 30);
/** Catch-all in front of everything under /api. */
export const globalLimiter = make(MINUTE, 100);
