import { createApp } from '../../src/app';
import { initTestIdp, makeClientKey, ClientKey } from '../helpers/auth';
import { TestServer } from '../helpers/server';
import { resetDatabase, disconnect, prisma } from '../helpers/db';
import { errorCode } from '../helpers/envelope';

const SUB = 'dev|racer';
const EMAIL = 'racer@ggi.local';
const PARALLEL = 10;

let server: TestServer;
let client: ClientKey;

beforeAll(async () => {
  await initTestIdp();
  client = await makeClientKey();
  server = await TestServer.start(createApp());
});

afterAll(async () => {
  await server.stop();
  await disconnect();
});

beforeEach(async () => {
  await resetDatabase();
});

/** A user whose free allowance is spent and who holds exactly one paid message. */
async function seedUserWithOneMessageLeft(): Promise<string> {
  const user = await prisma.user.create({
    data: { authProviderSub: SUB, email: EMAIL },
  });
  await prisma.monthlyFreeUsage.create({
    data: { userId: user.id, period: currentPeriod(), usedCount: 3 },
  });
  await prisma.subscription.create({
    data: {
      userId: user.id,
      tier: 'basic',
      maxMessages: 10,
      remainingMessages: 1,
      price: '9.99',
      billingCycle: 'monthly',
      autoRenew: true,
      status: 'active',
      startDate: new Date(),
      endDate: new Date(Date.now() + 30 * 24 * 3600 * 1000),
      renewalDate: new Date(Date.now() + 30 * 24 * 3600 * 1000),
    },
  });
  return user.id;
}

function currentPeriod(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

describe('quota deduction under concurrency', () => {
  it('lets exactly one of ten parallel requests spend the last message', async () => {
    const userId = await seedUserWithOneMessageLeft();

    // Every proof carries its own jti, so replay protection is not what is being
    // measured here — only the quota deduction is.
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, (_, i) =>
        server.signed({
          client,
          sub: SUB,
          email: EMAIL,
          method: 'post',
          path: '/api/v1/chat',
          body: { question: `concurrent ${i}` },
        }),
      ),
    );

    const succeeded = responses.filter((r) => r.status === 200);
    const refused = responses.filter((r) => r.status === 402);

    expect(succeeded).toHaveLength(1);
    expect(refused).toHaveLength(PARALLEL - 1);
    expect(refused.every((r) => errorCode(r) === 'QUOTA_EXCEEDED')).toBe(true);

    // The bundle is drained exactly once — never below zero, never twice.
    const sub = await prisma.subscription.findFirstOrThrow({ where: { userId } });
    expect(sub.remainingMessages).toBe(0);

    // And exactly one interaction was billed and recorded.
    expect(await prisma.chatInteraction.count()).toBe(1);
    expect(await prisma.quotaLedger.count()).toBe(1);
  });

  it('hands out no more than three free messages when fired in parallel', async () => {
    await prisma.user.create({ data: { authProviderSub: SUB, email: EMAIL } });

    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, (_, i) =>
        server.signed({
          client,
          sub: SUB,
          email: EMAIL,
          method: 'post',
          path: '/api/v1/chat',
          body: { question: `free race ${i}` },
        }),
      ),
    );

    expect(responses.filter((r) => r.status === 200)).toHaveLength(3);
    expect(responses.filter((r) => r.status === 402)).toHaveLength(PARALLEL - 3);

    const usage = await prisma.monthlyFreeUsage.findFirstOrThrow();
    expect(usage.usedCount).toBe(3);
  });

  it('rolls quota back when interaction persistence fails', async () => {
    await prisma.user.create({ data: { authProviderSub: SUB, email: EMAIL } });
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION fail_chat_insert() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'forced chat insert failure';
      END;
      $$ LANGUAGE plpgsql;
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER fail_chat_insert_trigger
      BEFORE INSERT ON "ChatInteraction"
      FOR EACH ROW EXECUTE FUNCTION fail_chat_insert();
    `);

    try {
      const res = await server.signed({
        client,
        sub: SUB,
        email: EMAIL,
        method: 'post',
        path: '/api/v1/chat',
        body: { question: 'must roll back' },
      });

      expect(res.status).toBe(500);
      expect(await prisma.monthlyFreeUsage.count()).toBe(0);
      expect(await prisma.chatInteraction.count()).toBe(0);
      expect(await prisma.quotaLedger.count()).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe(
        'DROP TRIGGER IF EXISTS fail_chat_insert_trigger ON "ChatInteraction"',
      );
      await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS fail_chat_insert()');
    }
  });
});
