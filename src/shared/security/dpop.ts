import {
  jwtVerify,
  calculateJwkThumbprint,
  importJWK,
  decodeProtectedHeader,
  JWK,
  JWTPayload,
} from 'jose';
import { createHash } from 'node:crypto';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';
import { nonceStore } from './nonce-store';

/** How long a proof stays acceptable. Also the nonce retention window. */
const MAX_AGE_SEC = 60;

export interface DpopInput {
  proof: string;
  accessToken: string;
  method: string;
  url: string;
  tokenCnfJkt?: string;
}

/**
 * Verifies a DPoP proof (RFC 9449). This is what makes possession of the access
 * token insufficient: the proof is signed by a key only the real client holds,
 * it names this exact request, and it can only be used once.
 */
export async function verifyDpop(input: DpopInput): Promise<void> {
  const { proof, accessToken, method, url, tokenCnfJkt } = input;

  let header: ReturnType<typeof decodeProtectedHeader>;
  try {
    header = decodeProtectedHeader(proof);
  } catch {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'Malformed DPoP proof');
  }

  const jwk = header.jwk as JWK | undefined;
  if (!jwk || header.typ !== 'dpop+jwt' || !header.alg) {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'Malformed DPoP proof');
  }
  // A proof must never carry private key material.
  if (jwk.d !== undefined) {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'DPoP proof carries a private key');
  }

  let payload: JWTPayload;
  try {
    const key = await importJWK(jwk, header.alg);
    ({ payload } = await jwtVerify(proof, key)); // proof is signed by the key it advertises
  } catch {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'DPoP proof signature invalid');
  }

  // 1. The proof must name this exact request, so it can't be moved to another route.
  if (payload['htm'] !== method || !sameUrl(payload['htu'], url)) {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'DPoP htm/htu mismatch');
  }

  // 2. Freshness — a proof captured yesterday is useless.
  const iat = Number(payload['iat'] ?? 0);
  if (!iat || Math.abs(Date.now() / 1000 - iat) > MAX_AGE_SEC) {
    throw new AppError(ErrorCode.REPLAY_DETECTED, 'DPoP proof expired');
  }

  // 3. The proof is for this exact access token, not merely this URL and key.
  const expectedAth = createHash('sha256').update(accessToken).digest('base64url');
  if (payload['ath'] !== expectedAth) {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'DPoP access-token hash mismatch');
  }

  // 4. Single use — a captured proof replayed within the window is rejected.
  const jti = typeof payload['jti'] === 'string' ? payload['jti'] : '';
  if (!jti || (await nonceStore.seen(jti))) {
    throw new AppError(ErrorCode.REPLAY_DETECTED, 'DPoP proof replayed');
  }
  await nonceStore.remember(jti, MAX_AGE_SEC);

  // 5. The access token must be bound to this very key, so a stolen token
  //    paired with an attacker's own key is refused.
  const thumbprint = await calculateJwkThumbprint(jwk);
  if (!tokenCnfJkt || tokenCnfJkt !== thumbprint) {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'Token is not bound to this DPoP key');
  }
}

/** Compare `htu` to the request URL, ignoring query and fragment per the RFC. */
function sameUrl(htu: unknown, actual: string): boolean {
  if (typeof htu !== 'string') return false;
  try {
    const a = new URL(htu);
    const b = new URL(actual);
    return a.origin === b.origin && a.pathname === b.pathname;
  } catch {
    return false;
  }
}
