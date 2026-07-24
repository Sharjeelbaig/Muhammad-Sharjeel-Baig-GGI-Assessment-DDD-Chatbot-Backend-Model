import type { Response } from 'supertest';

/**
 * Typed views over the shared response envelope. Supertest types `body` as
 * `any`, and reading straight off it disables every type-aware lint rule in the
 * assertion — which is exactly where a silent typo hurts most.
 */
export function data<T = Record<string, unknown>>(res: Response): T {
  return (res.body as { data: T }).data;
}

export function errorCode(res: Response): string | undefined {
  return (res.body as { error?: { code?: string } }).error?.code;
}
