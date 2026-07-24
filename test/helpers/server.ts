import type { Server } from 'node:http';
import type { Express } from 'express';
import request from 'supertest';
import { ClientKey, issueToken, makeDpopProof } from './auth';

/**
 * Runs the app on a real ephemeral port.
 *
 * Supertest can mount an app without listening, but DPoP proofs commit to the
 * absolute request URL — so the test has to know the host and port up front in
 * order to sign a proof the server will accept.
 */
export class TestServer {
  private constructor(
    readonly server: Server,
    readonly baseUrl: string,
  ) {}

  static start(app: Express): Promise<TestServer> {
    return new Promise((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address === null || typeof address === 'string') {
          throw new Error('expected an AddressInfo from the test server');
        }
        resolve(new TestServer(server, `http://127.0.0.1:${address.port}`));
      });
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.close((err) => (err ? reject(err) : resolve()));
    });
  }

  /**
   * Performs an authenticated request carrying a freshly signed proof for this
   * exact URL. It sends the request itself rather than handing back a builder,
   * because supertest's `Test` is thenable and would collapse into a `Response`
   * the moment it crossed a promise boundary.
   */
  async signed(opts: {
    client: ClientKey;
    sub: string;
    email: string;
    method: 'get' | 'post' | 'patch';
    path: string;
    body?: object;
    jti?: string;
    token?: string;
  }): Promise<request.Response> {
    const token =
      opts.token ?? (await issueToken({ sub: opts.sub, email: opts.email, jkt: opts.client.jkt }));
    const url = `${this.baseUrl}${opts.path.split('?')[0] ?? ''}`;
    const proof = await makeDpopProof(
      opts.client,
      opts.method.toUpperCase(),
      url,
      token,
      ...(opts.jti ? ([opts.jti] as const) : ([] as const)),
    );

    const req = request(this.server)
      [opts.method](opts.path)
      .set('Authorization', `DPoP ${token}`)
      .set('DPoP', proof)
      .set('Content-Type', 'application/json');

    return opts.body === undefined ? req.send() : req.send(opts.body);
  }
}
