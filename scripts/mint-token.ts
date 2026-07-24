/**
 * Dev helper: prints an access token and a matching DPoP proof so you can curl a
 * protected route by hand.
 *
 * A proof commits to one method and one URL and may only be used once, which
 * makes manual testing awkward without something like this. It signs with a
 * throwaway key pair, so it is only useful against a server configured to trust
 * the printed JWKS — never against the real IdP.
 *
 *   npx tsx scripts/mint-token.ts POST http://localhost:3000/api/v1/chat
 */
import {
  generateKeyPair,
  exportJWK,
  SignJWT,
  calculateJwkThumbprint,
  errors as joseErrors,
} from 'jose';
import { randomUUID } from 'node:crypto';

const [, , methodArg, urlArg, subArg] = process.argv;
const method = (methodArg ?? 'POST').toUpperCase();
const url = urlArg ?? 'http://localhost:3000/api/v1/chat';
const sub = subArg ?? 'dev|user';

const ISSUER = process.env['OIDC_ISSUER'] ?? 'https://test-idp.local/';
const AUDIENCE = process.env['OIDC_AUDIENCE'] ?? 'https://api.ggi.local';

async function main(): Promise<void> {
  const idp = await generateKeyPair('RS256', { extractable: true });
  const idpPublicJwk = await exportJWK(idp.publicKey);
  idpPublicJwk.kid = 'dev-key';
  idpPublicJwk.alg = 'RS256';

  const clientKeys = await generateKeyPair('ES256', { extractable: true });
  const clientPublicJwk = await exportJWK(clientKeys.publicKey);
  clientPublicJwk.alg = 'ES256';
  const jkt = await calculateJwkThumbprint(clientPublicJwk);

  const token = await new SignJWT({ email: `${sub}@ggi.local`, cnf: { jkt } })
    .setProtectedHeader({ alg: 'RS256', kid: 'dev-key' })
    .setSubject(sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(idp.privateKey);

  const proof = await new SignJWT({ htm: method, htu: url, jti: randomUUID() })
    .setProtectedHeader({ alg: 'ES256', typ: 'dpop+jwt', jwk: clientPublicJwk })
    .setIssuedAt()
    .sign(clientKeys.privateKey);

  console.log(`export TOKEN='${token}'`);
  console.log(`export PROOF='${proof}'`);
  console.log();
  console.log('# This token is signed by a throwaway key. Point the server at this JWKS:');
  console.log(`# ${JSON.stringify({ keys: [idpPublicJwk] })}`);
  console.log();
  console.log(`curl -X ${method} ${url} \\`);
  console.log(`  -H "Authorization: DPoP $TOKEN" \\`);
  console.log(`  -H "DPoP: $PROOF" \\`);
  console.log(`  -H "Content-Type: application/json" \\`);
  console.log(`  -d '{"question":"hello"}'`);
}

main().catch((err: unknown) => {
  if (err instanceof joseErrors.JOSEError) {
    console.error('failed to mint a token:', err.message);
  } else {
    console.error(err);
  }
  process.exit(1);
});
