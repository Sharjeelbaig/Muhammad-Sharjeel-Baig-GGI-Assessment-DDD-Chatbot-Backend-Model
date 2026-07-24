import { createHash, randomUUID } from 'node:crypto';
import { createServer, ServerResponse } from 'node:http';
import { calculateJwkThumbprint, exportJWK, generateKeyPair, SignJWT } from 'jose';

const host = '127.0.0.1';
const port = Number(process.env['DEV_IDP_PORT'] ?? 4010);
const issuer = `http://${host}:${port}/`;
const audience = process.env['OIDC_AUDIENCE'] ?? 'https://api.ggi.local';
const keyId = 'local-dev-key';

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(value, null, 2));
}

async function main(): Promise<void> {
  const idp = await generateKeyPair('RS256', { extractable: true });
  const publicJwk = await exportJWK(idp.publicKey);
  publicJwk.kid = keyId;
  publicJwk.alg = 'RS256';

  const server = createServer((req, res) => {
    void (async () => {
      const requestUrl = new URL(req.url ?? '/', issuer);

      if (req.method === 'GET' && requestUrl.pathname === '/.well-known/jwks.json') {
        return sendJson(res, 200, { keys: [publicJwk] });
      }

      if (req.method === 'GET' && requestUrl.pathname === '/.well-known/openid-configuration') {
        return sendJson(res, 200, {
          issuer,
          jwks_uri: `${issuer}.well-known/jwks.json`,
          token_endpoint: `${issuer}mint`,
        });
      }

      if (req.method === 'GET' && requestUrl.pathname === '/mint') {
        const method = (requestUrl.searchParams.get('method') ?? 'POST').toUpperCase();
        const targetText =
          requestUrl.searchParams.get('url') ?? 'http://localhost:3000/api/v1/chat';
        const sub = requestUrl.searchParams.get('sub') ?? 'dev|user';

        if (!/^[A-Z]+$/.test(method)) {
          return sendJson(res, 400, { error: 'method must contain only letters' });
        }

        let target: URL;
        try {
          target = new URL(targetText);
        } catch {
          return sendJson(res, 400, { error: 'url must be absolute' });
        }
        if (!['http:', 'https:'].includes(target.protocol)) {
          return sendJson(res, 400, { error: 'url must use http or https' });
        }

        const client = await generateKeyPair('ES256', { extractable: true });
        const clientPublicJwk = await exportJWK(client.publicKey);
        clientPublicJwk.alg = 'ES256';
        const jkt = await calculateJwkThumbprint(clientPublicJwk);
        const emailLocalPart = sub.replace(/[^a-zA-Z0-9._-]/g, '-');

        const accessToken = await new SignJWT({
          email: `${emailLocalPart}@ggi.local`,
          cnf: { jkt },
        })
          .setProtectedHeader({ alg: 'RS256', kid: keyId })
          .setSubject(sub)
          .setIssuer(issuer)
          .setAudience(audience)
          .setIssuedAt()
          .setExpirationTime('10m')
          .sign(idp.privateKey);

        const ath = createHash('sha256').update(accessToken).digest('base64url');
        const htu = `${target.origin}${target.pathname}`;
        const dpopProof = await new SignJWT({
          htm: method,
          htu,
          jti: randomUUID(),
          ath,
        })
          .setProtectedHeader({
            alg: 'ES256',
            typ: 'dpop+jwt',
            jwk: clientPublicJwk,
          })
          .setIssuedAt()
          .sign(client.privateKey);

        return sendJson(res, 200, { accessToken, dpopProof, method, url: target.href, sub });
      }

      return sendJson(res, 404, { error: 'not found' });
    })().catch((err: unknown) => {
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: 'local IdP failure' });
      else res.end();
    });
  });

  server.listen(port, host, () => {
    console.log(`Local development IdP listening at ${issuer}`);
    console.log(`JWKS: ${issuer}.well-known/jwks.json`);
    console.log('Development only. It binds to 127.0.0.1 and must never be deployed.');
  });
}

void main().catch((err: unknown) => {
  console.error('failed to start local development IdP', err);
  process.exitCode = 1;
});
