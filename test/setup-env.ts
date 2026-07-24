/**
 * Runs before the test framework and before any module is imported, because
 * `src/config/env.ts` validates `process.env` at import time.
 */
process.env['NODE_ENV'] = 'test';
process.env['OIDC_ISSUER'] ??= 'https://test-idp.local/';
process.env['OIDC_AUDIENCE'] ??= 'https://api.ggi.local';
process.env['OIDC_JWKS_URI'] ??= 'https://test-idp.local/.well-known/jwks.json';
process.env['CORS_ORIGINS'] ??= 'http://localhost:3000';
process.env['DATABASE_URL'] ??= 'postgresql://ggi:ggi@localhost:5432/ggi?schema=public';
// Deterministic billing in tests — no randomness to fight.
process.env['PAYMENT_FAILURE_RATE'] ??= '0';
