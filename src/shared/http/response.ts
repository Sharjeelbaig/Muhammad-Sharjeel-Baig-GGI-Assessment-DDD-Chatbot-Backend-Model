import { Response } from 'express';
import { getContext } from '../logging/context';

export function ok(res: Response, data: unknown, status = 200): void {
  res.status(status).json({ data, meta: { requestId: getContext()?.requestId } });
}
