import request from 'supertest';
import { createApp } from '../../src/app';
import { initTestIdp, makeClientKey, issueToken, ClientKey } from '../helpers/auth';
import { TestServer } from '../helpers/server';
import { resetDatabase, disconnect, prisma } from '../helpers/db';
import { data, errorCode } from '../helpers/envelope';

const SUB = 'dev|user';
const EMAIL = 'user@ggi.local';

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

const ask = (question = 'What is DDD?') =>
  server.signed({
    client,
    sub: SUB,
    email: EMAIL,
    method: 'post',
    path: '/api/v1/chat',
    body: { question },
  });

describe('POST /api/v1/chat', () => {
  it('rejects an unauthenticated request', async () => {
    const res = await request(server.server)
      .post('/api/v1/chat')
      .set('Content-Type', 'application/json')
      .send({ question: 'hi' });

    expect(res.status).toBe(401);
    expect(errorCode(res)).toBe('UNAUTHENTICATED');
  });

  it('rejects a valid token presented without a DPoP proof', async () => {
    const token = await issueToken({ sub: SUB, email: EMAIL, jkt: client.jkt });
    const res = await request(server.server)
      .post('/api/v1/chat')
      .set('Authorization', `DPoP ${token}`)
      .set('Content-Type', 'application/json')
      .send({ question: 'hi' });

    expect(res.status).toBe(401);
  });

  it('rejects a token bound to someone else’s key', async () => {
    const attacker = await makeClientKey();
    // The token was issued for `client`, but the attacker signs with their own key.
    const stolenToken = await issueToken({ sub: SUB, email: EMAIL, jkt: client.jkt });
    const res = await server.signed({
      client: attacker,
      sub: SUB,
      email: EMAIL,
      method: 'post',
      path: '/api/v1/chat',
      token: stolenToken,
      body: { question: 'hi' },
    });

    expect(res.status).toBe(401);
  });

  it('refuses a replayed proof', async () => {
    const jti = 'replayed-jti';
    const body = { question: 'hi' };
    const first = await server.signed({
      client,
      sub: SUB,
      email: EMAIL,
      method: 'post',
      path: '/api/v1/chat',
      jti,
      body,
    });
    expect(first.status).toBe(200);

    const replay = await server.signed({
      client,
      sub: SUB,
      email: EMAIL,
      method: 'post',
      path: '/api/v1/chat',
      jti,
      body,
    });

    expect(replay.status).toBe(401);
    expect(errorCode(replay)).toBe('REPLAY_DETECTED');
  });

  it('answers and persists the interaction', async () => {
    const res = await ask('Explain ports and adapters.');

    expect(res.status).toBe(200);
    expect(data(res)['quotaSource']).toBe('free');
    expect(data(res)['answer']).toContain('Mocked answer');
    expect(data(res)['tokensUsed']).toBeGreaterThan(0);

    const rows = await prisma.chatInteraction.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.question).toBe('Explain ports and adapters.');
    expect(rows[0]!.tokenUsage).toBeGreaterThan(0);
    expect(rows[0]!.requestId).toMatch(/^req_/);

    // The ledger records which source paid — the audit trail for usage history.
    const ledger = await prisma.quotaLedger.findMany();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.source).toBe('free');
  });

  it('allows exactly three free messages per calendar month, then refuses', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await ask(`question ${i}`);
      expect(res.status).toBe(200);
      expect(data(res)['quotaSource']).toBe('free');
    }

    const fourth = await ask('one too many');
    expect(fourth.status).toBe(402);
    expect(errorCode(fourth)).toBe('QUOTA_EXCEEDED');
  });

  it('falls through to a subscription once the free allowance is gone', async () => {
    for (let i = 0; i < 3; i++) await ask(`free ${i}`);

    const user = await prisma.user.findUniqueOrThrow({ where: { authProviderSub: SUB } });
    await prisma.subscription.create({
      data: {
        userId: user.id,
        tier: 'basic',
        maxMessages: 10,
        remainingMessages: 10,
        price: '9.99',
        billingCycle: 'monthly',
        autoRenew: true,
        status: 'active',
        startDate: new Date(),
        endDate: new Date(Date.now() + 30 * 24 * 3600 * 1000),
        renewalDate: new Date(Date.now() + 30 * 24 * 3600 * 1000),
      },
    });

    const res = await ask('paid question');
    expect(res.status).toBe(200);
    expect(data(res)['quotaSource']).toBe('subscription');

    const sub = await prisma.subscription.findFirstOrThrow({ where: { userId: user.id } });
    expect(sub.remainingMessages).toBe(9);
  });

  it('rejects unknown body fields', async () => {
    const res = await server.signed({
      client,
      sub: SUB,
      email: EMAIL,
      method: 'post',
      path: '/api/v1/chat',
      body: { question: 'hi', role: 'admin' },
    });

    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
  });

  it('strips HTML from a stored question', async () => {
    const res = await ask('<script>alert(1)</script>hello');
    expect(res.status).toBe(200);

    const rows = await prisma.chatInteraction.findMany();
    expect(rows[0]!.question).not.toContain('<script>');
  });
});

describe('GET /api/v1/chat/history', () => {
  it('returns only the caller’s own interactions', async () => {
    await ask('mine');

    const res = await server.signed({
      client,
      sub: SUB,
      email: EMAIL,
      method: 'get',
      path: '/api/v1/chat/history',
    });

    expect(res.status).toBe(200);
    expect(data(res)['items']).toHaveLength(1);
  });

  it('refuses to show another user’s history', async () => {
    const other = await prisma.user.create({
      data: { authProviderSub: 'dev|other', email: 'other@ggi.local' },
    });

    const res = await server.signed({
      client,
      sub: SUB,
      email: EMAIL,
      method: 'get',
      path: `/api/v1/chat/history?userId=${other.id}`,
    });

    expect(res.status).toBe(403);
    expect(errorCode(res)).toBe('FORBIDDEN');
  });
});
