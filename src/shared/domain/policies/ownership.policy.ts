import { Actor } from '../actor';
import { ForbiddenError } from '../../errors/app-error';

/** Reusable rule: only the owner or an admin may touch a resource. */
export function assertOwnerOrAdmin(actor: Actor, ownerId: string): void {
  if (actor.role !== 'admin' && actor.id !== ownerId) {
    throw new ForbiddenError('You may only access your own resources');
  }
}
