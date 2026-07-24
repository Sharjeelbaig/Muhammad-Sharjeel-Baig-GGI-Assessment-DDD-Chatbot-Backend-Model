import { prisma } from '../src/shared/db/prisma';

async function main() {
  await prisma.user.upsert({
    where: { authProviderSub: 'dev|admin' },
    update: {},
    create: { authProviderSub: 'dev|admin', email: 'admin@ggi.local', role: 'admin' },
  });
  await prisma.user.upsert({
    where: { authProviderSub: 'dev|user' },
    update: {},
    create: { authProviderSub: 'dev|user', email: 'user@ggi.local', role: 'user' },
  });
  // eslint-disable-next-line no-console
  console.log('seeded');
}
main().finally(() => prisma.$disconnect());
