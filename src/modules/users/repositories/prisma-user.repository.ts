import { PrismaClient, Prisma } from '@prisma/client';
import { DomainUser, UserRepository } from '../domain/repositories/user.repository';

type Row = Prisma.UserGetPayload<object>;

function toDomain(r: Row): DomainUser {
  return {
    id: r.id,
    authProviderSub: r.authProviderSub,
    email: r.email,
    role: r.role,
  };
}

export class PrismaUserRepository implements UserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findByAuthSub(sub: string): Promise<DomainUser | null> {
    const r = await this.prisma.user.findUnique({ where: { authProviderSub: sub } });
    return r ? toDomain(r) : null;
  }

  /** Just-in-time provisioning: first login creates the row, later logins refresh the email. */
  async upsertFromToken(input: { sub: string; email: string }): Promise<DomainUser> {
    const r = await this.prisma.user.upsert({
      where: { authProviderSub: input.sub },
      create: { authProviderSub: input.sub, email: input.email },
      update: { email: input.email },
    });
    return toDomain(r);
  }
}
