import request from 'supertest';
import { createApp } from '../../src/app';
import { initTestIdp, makeClientKey, issueToken, makeDpopProof, ClientKey } from '../helpers/auth';
import { TestServer } from '../helpers/server';
import { resetDatabase, disconnect, prisma } from '../helpers/db';
import { data, errorCode } from '../helpers/envelope';

const USER_SUB = 'dev|plain-user';
const USER_EMAIL = 'plain@ggi.local';
const ADMIN_SUB = 'dev|admin-user';
const ADMIN_EMAIL = 'admin@ggi.local';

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

/** Roles come from our database, so an admin has to be provisioned there. */
async function promoteToAdmin(sub: string, email: string): Promise<void> {
  await prisma.user.upsert({
    where: { authProviderSub: sub },
    update: { role: 'admin' },
    create: { authProviderSub: sub, email, role: 'admin' },
  });
}

describe('health endpoint', () => {
  it('answers without a token and reports database reachability', async () => {
    const res = await request(server.server).get('/health');

    expect(res.status).toBe(200);
    expect(data(res)['status']).toBe('ok');
    expect(data(res)['checks']).toEqual({ db: 'up' });
  });
});

describe('RBAC on /api/v1/metrics', () => {
  it('refuses a plain user', async () => {
    const res = await server.signed({
      client,
      sub: USER_SUB,
      email: USER_EMAIL,
      method: 'get',
      path: '/api/v1/metrics',
    });

    expect(res.status).toBe(403);
    expect(errorCode(res)).toBe('FORBIDDEN');
  });

  it('serves an admin', async () => {
    await promoteToAdmin(ADMIN_SUB, ADMIN_EMAIL);

    const res = await server.signed({
      client,
      sub: ADMIN_SUB,
      email: ADMIN_EMAIL,
      method: 'get',
      path: '/api/v1/metrics',
    });

    expect(res.status).toBe(200);
    expect(data(res)['users']).toBeDefined();
    expect(data(res)['subscriptions']).toBeDefined();
    expect(data(res)['usage']).toBeDefined();
    expect(data(res)['billing']).toBeDefined();
  });

  it('ignores a role claim smuggled in the token', async () => {
    // The IdP says admin; our database says user. Ours wins.
    const token = await issueToken({ sub: USER_SUB, email: USER_EMAIL, jkt: client.jkt });
    await prisma.user.create({
      data: { authProviderSub: USER_SUB, email: USER_EMAIL, role: 'user' },
    });

    const res = await server.signed({
      client,
      sub: USER_SUB,
      email: USER_EMAIL,
      method: 'get',
      path: '/api/v1/metrics',
      token,
    });

    expect(res.status).toBe(403);
  });
});

describe('security middleware', () => {
  it('sets the helmet headers', async () => {
    const res = await request(server.server).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-frame-options']).toBeDefined();
  });

  it('returns a correlating request id', async () => {
    const res = await request(server.server).get('/health');
    expect(res.headers['x-request-id']).toMatch(/^req_/);
  });

  it('rejects a disallowed origin', async () => {
    const res = await request(server.server)
      .get('/health')
      .set('Origin', 'https://evil.example.com');

    expect(res.status).toBe(500);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows an origin on the allowlist', async () => {
    const res = await request(server.server).get('/health').set('Origin', 'http://localhost:3000');

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });

  it('refuses a non-JSON content type on writes', async () => {
    const res = await request(server.server)
      .post('/api/v1/chat')
      .set('Content-Type', 'text/plain')
      .send('question=hi');

    expect(res.status).toBe(415);
    expect(errorCode(res)).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('refuses a body over the size limit', async () => {
    const res = await request(server.server)
      .post('/api/v1/chat')
      .set('Content-Type', 'application/json')
      .send({ question: 'x'.repeat(200_000) });

    expect(res.status).toBe(413);
    expect(errorCode(res)).toBe('PAYLOAD_TOO_LARGE');
  });

  it('never leaks an internal error to the caller', async () => {
    const res = await request(server.server)
      .post('/api/v1/chat')
      .set('Content-Type', 'application/json')
      .send({ question: 'hi' });

    expect(res.body).not.toHaveProperty('stack');
    expect(JSON.stringify(res.body)).not.toContain('at ');
  });

  it('rejects a DPoP proof made for a different access token', async () => {
    const token = await issueToken({ sub: USER_SUB, email: USER_EMAIL, jkt: client.jkt });
    const url = `${server.baseUrl}/api/v1/metrics`;
    const proof = await makeDpopProof(client, 'GET', url, `${token}.different`);

    const res = await request(server.server)
      .get('/api/v1/metrics')
      .set('Authorization', `DPoP ${token}`)
      .set('DPoP', proof);

    expect(res.status).toBe(401);
    expect(errorCode(res)).toBe('UNAUTHENTICATED');
  });
});

describe('rate limiting', () => {
  it('throttles the chat surface once the per-user budget is spent', async () => {
    // The chat limiter allows 20/min. Fire past it and the last calls must be
    // refused by the limiter rather than by quota.
    const statuses: number[] = [];
    for (let i = 0; i < 25; i++) {
      const res = await server.signed({
        client,
        sub: USER_SUB,
        email: USER_EMAIL,
        method: 'post',
        path: '/api/v1/chat',
        body: { question: `flood ${i}` },
      });
      statuses.push(res.status);
      if (res.status === 429) break;
    }

    expect(statuses).toContain(429);
  }, 60_000);
});
