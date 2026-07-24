import {
  generateKeyPair,
  exportJWK,
  SignJWT,
  calculateJwkThumbprint,
  createLocalJWKSet,
  JWK,
  CryptoKey,
} from 'jose';
import { createHash, randomUUID } from 'node:crypto';
import { setKeySet } from '../../src/shared/security/jwt-verifier';

export const TEST_ISSUER = 'https://test-idp.local/';
export const TEST_AUDIENCE = 'https://api.ggi.local';

let idpPrivateKey: CryptoKey;

/**
 * Stands up a local identity provider: a real signing key whose public half is
 * published as a JWKS, which the verifier is then pointed at.
 *
 * This mocks the *provider*, not the verification. Tokens are genuinely signed
 * and the app checks signature, issuer, audience and expiry exactly as it would
 * in production — nothing is bypassed.
 */
export async function initTestIdp(): Promise<void> {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  idpPrivateKey = privateKey;

  const publicJwk = await exportJWK(publicKey);
  publicJwk.kid = 'test-key';
  publicJwk.alg = 'RS256';

  setKeySet(createLocalJWKSet({ keys: [publicJwk] }));
}

export interface ClientKey {
  privateKey: CryptoKey;
  publicJwk: JWK;
  jkt: string;
}

/** A client-held key pair for DPoP, plus the thumbprint tokens bind to. */
export async function makeClientKey(): Promise<ClientKey> {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  const publicJwk = await exportJWK(publicKey);
  publicJwk.alg = 'ES256';
  return { privateKey, publicJwk, jkt: await calculateJwkThumbprint(publicJwk) };
}

/** A genuine access token signed by the mock IdP and bound to a DPoP key. */
export function issueToken(opts: {
  sub: string;
  email: string;
  jkt: string;
  expiresIn?: string;
}): Promise<string> {
  return new SignJWT({ email: opts.email, cnf: { jkt: opts.jkt } })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setSubject(opts.sub)
    .setIssuer(TEST_ISSUER)
    .setAudience(TEST_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '5m')
    .sign(idpPrivateKey);
}

/**
 * A fresh proof for exactly one request. `htu` must match the URL the server
 * sees, which is why the tests run the app on a real port.
 */
export function makeDpopProof(
  client: ClientKey,
  method: string,
  url: string,
  accessToken: string,
  jti: string = randomUUID(),
): Promise<string> {
  const ath = createHash('sha256').update(accessToken).digest('base64url');
  return new SignJWT({ htm: method, htu: url, jti, ath })
    .setProtectedHeader({ alg: 'ES256', typ: 'dpop+jwt', jwk: client.publicJwk })
    .setIssuedAt()
    .sign(client.privateKey);
}
