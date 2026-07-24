import { createApp } from '../../src/app';
import { initTestIdp, makeClientKey, ClientKey } from '../helpers/auth';
import { TestServer } from '../helpers/server';
import { resetDatabase, disconnect, prisma } from '../helpers/db';
import { data, errorCode } from '../helpers/envelope';

const SUB = 'dev|subscriber';
const EMAIL = 'subscriber@ggi.local';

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

const call = (method: 'get' | 'post' | 'patch', path: string, body?: object) =>
  server.signed({ client, sub: SUB, email: EMAIL, method, path, ...(body ? { body } : {}) });

const createPro = () =>
  call('post', '/api/v1/subscriptions', {
    tier: 'pro',
    billingCycle: 'monthly',
    autoRenew: true,
  });

describe('POST /api/v1/subscriptions', () => {
  it('creates a bundle with computed quota, price and dates', async () => {
    const res = await createPro();

    expect(res.status).toBe(201);
    const body = data(res);
    expect(body['tier']).toBe('pro');
    expect(body['maxMessages']).toBe(100);
    expect(body['remainingMessages']).toBe(100);
    expect(body['price']).toBe(29.99);
    expect(body['status']).toBe('active');
    expect(new Date(body['endDate'] as string).getTime()).toBeGreaterThan(Date.now());
    expect(body['renewalDate']).toBeDefined();
  });

  it('creates an unlimited enterprise bundle', async () => {
    const res = await call('post', '/api/v1/subscriptions', {
      tier: 'enterprise',
      billingCycle: 'yearly',
      autoRenew: false,
    });

    expect(res.status).toBe(201);
    expect(data(res)['maxMessages']).toBeNull();
    expect(data(res)['remainingMessages']).toBeNull();
  });

  it('ignores an attempt to set the owner through the body', async () => {
    const victim = await prisma.user.create({
      data: { authProviderSub: 'dev|victim', email: 'victim@ggi.local' },
    });

    const res = await call('post', '/api/v1/subscriptions', {
      tier: 'basic',
      billingCycle: 'monthly',
      autoRenew: true,
      userId: victim.id,
    });

    // The strict schema refuses the extra key outright.
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
    expect(await prisma.subscription.count({ where: { userId: victim.id } })).toBe(0);
  });

  it('rejects an unknown tier', async () => {
    const res = await call('post', '/api/v1/subscriptions', {
      tier: 'platinum',
      billingCycle: 'monthly',
      autoRenew: true,
    });
    expect(res.status).toBe(400);
  });
});

describe('subscription management', () => {
  it('supports several active bundles for one user', async () => {
    await createPro();
    await call('post', '/api/v1/subscriptions', {
      tier: 'basic',
      billingCycle: 'monthly',
      autoRenew: true,
    });

    const res = await call('get', '/api/v1/subscriptions');
    expect(res.status).toBe(200);
    expect(data(res)['items']).toHaveLength(2);
  });

  it('toggles auto-renew', async () => {
    const created = await createPro();
    const id = data(created)['id'] as string;

    const res = await call('patch', `/api/v1/subscriptions/${id}`, { autoRenew: false });

    expect(res.status).toBe(200);
    expect(data(res)['autoRenew']).toBe(false);
  });

  it('refuses to mutate anything but auto-renew', async () => {
    const created = await createPro();
    const id = data(created)['id'] as string;

    const res = await call('patch', `/api/v1/subscriptions/${id}`, { remainingMessages: 9999 });
    expect(res.status).toBe(400);
  });

  it('cancels without destroying history', async () => {
    const created = await createPro();
    const id = data(created)['id'] as string;
    const user = await prisma.user.findUniqueOrThrow({ where: { authProviderSub: SUB } });

    // Some usage history that must survive the cancellation.
    await prisma.chatInteraction.create({
      data: {
        userId: user.id,
        question: 'q',
        answer: 'a',
        tokenUsage: 12,
        requestId: 'req_test',
      },
    });

    const res = await call('post', `/api/v1/subscriptions/${id}/cancel`);

    expect(res.status).toBe(200);
    expect(data(res)['status']).toBe('cancelled');
    expect(data(res)['autoRenew']).toBe(false);

    // The row is still there, and so is every interaction.
    expect(await prisma.subscription.findUnique({ where: { id } })).not.toBeNull();
    expect(await prisma.chatInteraction.count({ where: { userId: user.id } })).toBe(1);
  });

  it('refuses to touch a bundle belonging to someone else', async () => {
    const other = await prisma.user.create({
      data: { authProviderSub: 'dev|other-owner', email: 'other-owner@ggi.local' },
    });
    const theirs = await prisma.subscription.create({
      data: {
        userId: other.id,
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

    const read = await call('get', `/api/v1/subscriptions/${theirs.id}`);
    expect(read.status).toBe(403);

    const cancel = await call('post', `/api/v1/subscriptions/${theirs.id}/cancel`);
    expect(cancel.status).toBe(403);
    expect(errorCode(cancel)).toBe('FORBIDDEN');

    // And it really was not cancelled.
    const untouched = await prisma.subscription.findUniqueOrThrow({ where: { id: theirs.id } });
    expect(untouched.status).toBe('active');
  });

  it('returns 404 for a bundle that does not exist', async () => {
    const res = await call('get', '/api/v1/subscriptions/2b1e7b3e-0000-4000-8000-000000000000');
    expect(res.status).toBe(404);
  });

  it('rejects a malformed id before it reaches the database', async () => {
    const res = await call('get', '/api/v1/subscriptions/not-a-uuid');
    expect(res.status).toBe(400);
  });
});
