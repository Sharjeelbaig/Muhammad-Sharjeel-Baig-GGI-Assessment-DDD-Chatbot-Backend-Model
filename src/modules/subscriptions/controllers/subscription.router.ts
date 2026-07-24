import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { validateBody } from '../../../shared/validation/validate';
import { subscriptionLimiter } from '../../../shared/http/rate-limit';
import { ok } from '../../../shared/http/response';
import { AppError } from '../../../shared/errors/app-error';
import { ErrorCode } from '../../../shared/errors/error-codes';
import { CreateSubscriptionDto, PatchSubscriptionDto, ListQueryDto } from './dto';
import { CreateSubscription } from '../application/create-subscription';
import {
  CancelSubscription,
  GetSubscription,
  ListSubscriptions,
  SetAutoRenew,
} from '../application/manage-subscription';
import { SubscriptionProps } from '../domain/entities/subscription';

export interface SubscriptionRouterDeps {
  createSubscription: CreateSubscription;
  cancelSubscription: CancelSubscription;
  setAutoRenew: SetAutoRenew;
  getSubscription: GetSubscription;
  listSubscriptions: ListSubscriptions;
}

/** The API shape — deliberately not the entity snapshot, which carries a Tier object. */
function present(s: Readonly<SubscriptionProps>) {
  return {
    id: s.id,
    userId: s.userId,
    tier: s.tier.name,
    maxMessages: s.tier.maxMessages,
    remainingMessages: s.remainingMessages,
    price: s.price,
    billingCycle: s.billingCycle,
    autoRenew: s.autoRenew,
    status: s.status,
    startDate: s.startDate,
    endDate: s.endDate,
    renewalDate: s.renewalDate,
  };
}

/**
 * Express 5 types a route param as `string | string[]`. Validating it as a UUID
 * both narrows the type and keeps malformed ids from ever reaching a query.
 */
function idParam(req: Request): string {
  const raw = req.params.id;
  const id = Array.isArray(raw) ? raw[0] : raw;
  if (!id || !z.string().uuid().safeParse(id).success) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, 'Invalid subscription id');
  }
  return id;
}

/** Keeps every handler's error path identical without repeating try/catch. */
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res).catch(next);
  };
}

export function subscriptionRouter(deps: SubscriptionRouterDeps): Router {
  const r = Router();
  r.use(subscriptionLimiter);

  r.post(
    '/subscriptions',
    validateBody(CreateSubscriptionDto),
    handle(async (req, res) => {
      const created = await deps.createSubscription.execute(
        req.actor!,
        req.body as CreateSubscriptionDto,
      );
      ok(res, present(created), 201);
    }),
  );

  r.get(
    '/subscriptions',
    handle(async (req, res) => {
      const query = ListQueryDto.safeParse(req.query);
      if (!query.success) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, 'Invalid query parameters');
      }
      const targetUserId = query.data.userId ?? req.actor!.id;
      const items = await deps.listSubscriptions.execute(req.actor!, targetUserId);
      ok(res, { items: items.map(present) });
    }),
  );

  r.get(
    '/subscriptions/:id',
    handle(async (req, res) => {
      ok(res, present(await deps.getSubscription.execute(req.actor!, idParam(req))));
    }),
  );

  r.patch(
    '/subscriptions/:id',
    validateBody(PatchSubscriptionDto),
    handle(async (req, res) => {
      const { autoRenew } = req.body as PatchSubscriptionDto;
      ok(res, present(await deps.setAutoRenew.execute(req.actor!, idParam(req), autoRenew)));
    }),
  );

  r.post(
    '/subscriptions/:id/cancel',
    handle(async (req, res) => {
      ok(res, present(await deps.cancelSubscription.execute(req.actor!, idParam(req))));
    }),
  );

  return r;
}
