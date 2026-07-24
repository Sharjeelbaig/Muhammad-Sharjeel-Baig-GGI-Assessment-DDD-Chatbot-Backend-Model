import { createRemoteJWKSet, jwtVerify, JWTPayload, JWTVerifyGetKey } from 'jose';
import { env } from '../../config/env';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-codes';

export interface VerifiedToken {
  sub: string;
  email: string;
  /** DPoP key thumbprint the token is bound to (`cnf.jkt`), when present. */
  cnfJkt?: string;
  raw: JWTPayload;
}

/**
 * Built lazily so the app can boot (and tests can swap the key set) without
 * reaching out to the IdP at import time.
 */
let jwks: JWTVerifyGetKey | undefined;

function keySet(): JWTVerifyGetKey {
  if (!jwks) {
    if (!env.OIDC_JWKS_URI) {
      throw new AppError(ErrorCode.INTERNAL_ERROR, 'OIDC_JWKS_URI is not configured');
    }
    // createRemoteJWKSet caches the keys and handles rotation for us.
    jwks = createRemoteJWKSet(new URL(env.OIDC_JWKS_URI));
  }
  return jwks;
}

/** Tests point the verifier at a local key set instead of a real IdP. */
export function setKeySet(next: JWTVerifyGetKey): void {
  jwks = next;
}

export async function verifyAccessToken(token: string): Promise<VerifiedToken> {
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, keySet(), {
      // Issuer and audience are optional in the env schema but must be enforced
      // whenever they are configured — that is the iss/aud validation requirement.
      ...(env.OIDC_ISSUER ? { issuer: env.OIDC_ISSUER } : {}),
      ...(env.OIDC_AUDIENCE ? { audience: env.OIDC_AUDIENCE } : {}),
      clockTolerance: 5, // exp/nbf with a small allowance for clock skew
    }));
  } catch {
    // Deliberately opaque: never tell a caller *why* their token failed.
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'Invalid or expired token');
  }

  if (!payload.sub) {
    throw new AppError(ErrorCode.UNAUTHENTICATED, 'Token has no subject');
  }

  const cnf = payload['cnf'] as { jkt?: string } | undefined;
  return {
    sub: payload.sub,
    email: typeof payload['email'] === 'string' ? payload['email'] : '',
    ...(cnf?.jkt ? { cnfJkt: cnf.jkt } : {}),
    raw: payload,
  };
}
