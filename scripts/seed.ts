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
  console.log('seeded');
}

main()
  .catch((err: unknown) => {
    console.error('seed failed:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
