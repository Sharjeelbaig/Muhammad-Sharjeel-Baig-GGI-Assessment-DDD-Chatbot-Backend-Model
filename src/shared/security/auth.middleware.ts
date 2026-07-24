import { RequestHandler } from 'express';
import { verifyAccessToken } from './jwt-verifier';
import { verifyDpop } from './dpop';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';
import { UserRepository } from '../../modules/users/domain/repositories/user.repository';
import { Actor } from '../domain/actor';
import { getContext } from '../logging/context';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor?: Actor;
    }
  }
}

/**
 * The single gate in front of every `/api` route: verify the token, verify the
 * proof-of-possession, then resolve the caller to a row in our own database.
 */
export function authMiddleware(users: UserRepository): RequestHandler {
  return (req, _res, next) => {
    void (async () => {
      try {
        const [scheme, token] = (req.header('authorization') ?? '').split(' ');
        if (scheme !== 'DPoP' || !token) {
          throw new AppError(ErrorCode.UNAUTHENTICATED, 'Missing DPoP authorization header');
        }
        const proof = req.header('dpop');
        if (!proof) {
          throw new AppError(ErrorCode.UNAUTHENTICATED, 'Missing DPoP proof header');
        }

        const verified = await verifyAccessToken(token);

        const url = `${req.protocol}://${req.get('host') ?? ''}${req.originalUrl.split('?')[0]}`;
        await verifyDpop({
          proof,
          accessToken: token,
          method: req.method,
          url,
          ...(verified.cnfJkt ? { tokenCnfJkt: verified.cnfJkt } : {}),
        });

        // Just-in-time provisioning: first login creates the local user row.
        const user = await users.upsertFromToken({ sub: verified.sub, email: verified.email });

        // The role comes from our database, never from a token claim — an IdP
        // misconfiguration must not be able to hand out admin.
        req.actor = { id: user.id, role: user.role };

        const ctx = getContext();
        if (ctx) ctx.userId = user.id; // from here on, every log line carries the user id

        next();
      } catch (err) {
        next(err);
      }
    })();
  };
}
