import { Role } from '../../../../shared/domain/actor';

export interface DomainUser {
  id: string;
  authProviderSub: string;
  email: string;
  role: Role;
}

export interface UserRepository {
  findByAuthSub(sub: string): Promise<DomainUser | null>;
  /** Just-in-time provisioning on first login. */
  upsertFromToken(input: { sub: string; email: string }): Promise<DomainUser>;
}
