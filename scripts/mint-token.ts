/** Requests a token and matching one-use proof from scripts/dev-idp.ts. */

const [, , methodArg, urlArg, subArg] = process.argv;
const method = (methodArg ?? 'POST').toUpperCase();
const url = urlArg ?? 'http://localhost:3000/api/v1/chat';
const sub = subArg ?? 'dev|user';
const idpBaseUrl = process.env['DEV_IDP_URL'] ?? 'http://127.0.0.1:4010';

async function main(): Promise<void> {
  const mintUrl = new URL('/mint', idpBaseUrl);
  mintUrl.searchParams.set('method', method);
  mintUrl.searchParams.set('url', url);
  mintUrl.searchParams.set('sub', sub);

  let response: Response;
  try {
    response = await fetch(mintUrl);
  } catch {
    throw new Error(`local IdP is not running; start it with: npm run dev:idp`);
  }
  if (!response.ok) {
    throw new Error(`local IdP returned ${response.status}: ${await response.text()}`);
  }

  const result = (await response.json()) as {
    accessToken: string;
    dpopProof: string;
  };
  console.log(`export TOKEN='${result.accessToken}'`);
  console.log(`export PROOF='${result.dpopProof}'`);
  console.log('');
  console.log(`curl -X ${method} ${url} \\`);
  console.log(`  -H "Authorization: DPoP $TOKEN" \\`);
  console.log(`  -H "DPoP: $PROOF" \\`);
  if (method === 'GET') {
    console.log(`  -H "Content-Type: application/json"`);
  } else {
    console.log(`  -H "Content-Type: application/json" \\`);
    console.log(`  -d '{"question":"hello"}'`);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
