const port = Number(process.env['DEV_IDP_PORT'] ?? 4010);
const issuer = `http://127.0.0.1:${port}/`;

// Set these before importing the server. env.ts loads .env without overriding
// values already present in process.env, so DATABASE_URL still comes from .env
// while authentication is deliberately pointed at the local development IdP.
process.env['OIDC_ISSUER'] = issuer;
process.env['OIDC_AUDIENCE'] ??= 'https://api.ggi.local';
process.env['OIDC_JWKS_URI'] = `${issuer}.well-known/jwks.json`;

void import('../src/server').catch((err: unknown) => {
  console.error('failed to start local API', err);
  process.exitCode = 1;
});
