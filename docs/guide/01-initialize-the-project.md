# Lesson 01 — Initialize the Project

**Goal:** go from an empty folder to a running, strictly-typed, linted Express
server with the DDD folder skeleton in place. Every command is spelled out.

You'll write these files yourself. Type them; don't paste blindly.

---

## Concepts (2 minutes)

- **Why TypeScript strict mode?** The assessment requires it, and strictness is
  what makes the domain layer trustworthy — no implicit `any`, no accidental
  `undefined`. Strictness is a *design tool*, not a nuisance.
- **Why set up linting/formatting first?** So every later file is consistent and
  CI can enforce it. Cheap now, painful to retrofit.
- **Why create the folders before the code?** The folder tree *is* the
  architecture. Seeing `domain/`, `application/`, `infrastructure/`, `interface/`
  keeps you honest about where each file belongs.

---

## Step 1 — Create the repo and Node project

```bash
mkdir ggi-backend && cd ggi-backend
git init
npm init -y
```

Set Node engine and mark the package private. Open `package.json` and add:

```jsonc
{
  "private": true,
  "engines": { "node": ">=20" },
  "type": "commonjs"
}
```

## Step 2 — Install dependencies

Runtime deps (you'll use each in a later lesson):

```bash
npm install express cors helmet express-rate-limit zod jose pino pino-http sanitize-html
```

Dev deps (TypeScript, runner, linting, tests, Prisma):

```bash
npm install -D typescript tsx @types/node @types/express @types/cors \
  @types/sanitize-html eslint @typescript-eslint/parser \
  @typescript-eslint/eslint-plugin prettier eslint-config-prettier \
  jest ts-jest @types/jest supertest @types/supertest prisma
```

What each is for, in one line:

| Package | Role |
|---|---|
| `express` `cors` `helmet` `express-rate-limit` | HTTP + security middleware (Lesson 06/07) |
| `zod` | schema validation for env + request bodies |
| `jose` | verify JWTs against JWKS, build/verify DPoP proofs (Lesson 06) |
| `pino` `pino-http` | structured logging (Lesson 02) |
| `sanitize-html` | XSS sanitization of user text |
| `typescript` `tsx` | compile + run TS (tsx runs TS directly in dev) |
| `prisma` | schema, migrations, DB client (Lesson 03) |
| `jest` `ts-jest` `supertest` | unit + integration tests (Lesson 11) |
| `eslint` `prettier` + plugins | lint + format (enforced in CI) |

## Step 3 — TypeScript config (strict)

Create `tsconfig.json`:

```jsonc
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "CommonJS",
    "moduleResolution": "Node",
    "outDir": "dist",
    "rootDir": ".",
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,

    // strictness — the important part
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "exactOptionalPropertyTypes": true,
    "noFallthroughCasesInSwitch": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true
  },
  "include": ["src", "scripts", "test"],
  "exclude": ["dist", "node_modules"]
}
```

> `noUncheckedIndexedAccess` makes `arr[0]` typed as `T | undefined`. It's stricter
> than the assessment asks, but it catches real bugs and looks great in a review.

## Step 4 — ESLint + Prettier

`.prettierrc.json`:

```json
{ "singleQuote": true, "semi": true, "trailingComma": "all", "printWidth": 100 }
```

`.eslintrc.cjs`:

```js
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: { project: './tsconfig.json' },
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended-type-checked',
    'prettier',
  ],
  env: { node: true, es2022: true },
  ignorePatterns: ['dist', 'node_modules'],
  rules: {
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/explicit-function-return-type': 'off',
  },
};
```

Add scripts to `package.json`:

```jsonc
"scripts": {
  "dev": "tsx watch src/server.ts",
  "build": "tsc -p tsconfig.json",
  "start": "node dist/src/server.js",
  "typecheck": "tsc -p tsconfig.json --noEmit",
  "lint": "eslint \"{src,scripts,test}/**/*.ts\"",
  "format": "prettier --write \"{src,scripts,test}/**/*.ts\"",
  "test": "jest --runInBand"
}
```

## Step 5 — Create the DDD folder skeleton

This tree is your architecture made visible. Create it now (empty folders are
fine; you'll fill them lesson by lesson):

The assessment names the layers it wants to see, so the folders use exactly those
names — `domain/entities`, `domain/services`, `domain/policies`, `repositories`,
`controllers`. A reviewer should be able to tick the architecture requirement off
by running `tree src/`.

```bash
mkdir -p \
  src/config \
  src/shared/domain/policies src/shared/errors src/shared/logging src/shared/http src/shared/security src/shared/validation \
  src/modules/chat/domain/{entities,services,policies,repositories} \
  src/modules/chat/{application,repositories,controllers,infrastructure} \
  src/modules/subscriptions/domain/{entities,services,policies,repositories} \
  src/modules/subscriptions/{application,repositories,controllers,infrastructure} \
  src/modules/users/domain/repositories src/modules/users/repositories \
  src/observability \
  prisma test/unit test/integration test/helpers test/fakes scripts
```

Resulting shape (memorize the layers per module):

```
src/
  config/                      # env loading + validation
  shared/                      # cross-cutting, mostly framework-agnostic
    domain/{policies}  errors/  logging/  http/  security/  validation/
  modules/
    chat/
      domain/                  # PURE — no express, no prisma
        entities/              # ChatInteraction, MonthlyFreeUsage
        services/              # QuotaService (logic spanning entities)
        policies/              # authorization rules expressed in domain terms
        repositories/          # PORTS: interfaces the domain declares
      application/             # use cases orchestrating the domain
      repositories/            # ADAPTERS: Prisma implementations of the ports
      controllers/             # Express routers/controllers + DTOs
      infrastructure/          # non-repository adapters (mock OpenAI, payments)
    subscriptions/             # same five layers
    users/                     # supporting module: domain/repositories + repositories
  observability/               # health + metrics
prisma/                        # schema.prisma + migrations
test/ { unit, integration, helpers, fakes }
scripts/                       # seed, mint-token helpers
```

- **domain/entities/** — entities and value objects: identity, state, invariants.
- **domain/services/** — logic that spans entities and belongs to no single one.
- **domain/policies/** — authorization/business rules stated in domain terms, so
  access control is enforced at the domain level and not only at the controller.
- **domain/repositories/** — the **ports**: interfaces the domain declares to say
  what it needs from storage. Pure TypeScript, domain types only.
- **application/** — use cases that orchestrate the domain.
- **repositories/** — the **adapters**: Prisma implementations of those ports.
  The only place (with `shared/db`) allowed to import `@prisma/client`.
- **controllers/** — Express routers/controllers + request/response DTOs.
- **infrastructure/** — adapters that aren't repositories: the mock OpenAI client,
  the mock payment gateway.

> **Why `repositories/` appears twice.** `domain/repositories/` holds the
> *interface* and `repositories/` holds the *Prisma implementation*. That split is
> the dependency rule made physical: the domain owns the contract, infrastructure
> obeys it. Both sides depend on the interface; neither depends on the other.

## Step 6 — A first running server (proof of life)

`src/server.ts`:

```ts
import { createApp } from './app';

const port = Number(process.env.PORT ?? 3000);
createApp().listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`listening on http://localhost:${port}`);
});
```

`src/app.ts` (kept tiny for now — it grows every lesson):

```ts
import express, { Express } from 'express';

export function createApp(): Express {
  const app = express();
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ data: { status: 'ok' } });
  });

  return app;
}
```

> Notice `createApp()` returns the app instead of starting it. That separation
> lets your integration tests (Lesson 11) mount the app with **supertest** without
> opening a real port. Small choice, big testability win — mention it.

## Step 7 — `.gitignore` and first commit

`.gitignore`:

```
node_modules
dist
.env
*.log
coverage
```

```bash
npm run typecheck        # should pass with zero errors
npm run dev              # starts the server
```

In another terminal:

```bash
curl http://localhost:3000/health
# {"data":{"status":"ok"}}
```

Commit:

```bash
git add -A && git commit -m "chore: scaffold TypeScript + Express + DDD skeleton"
```

---

## Checkpoint

- [ ] `npm run typecheck` passes.
- [ ] `npm run dev` serves `GET /health` → `{"data":{"status":"ok"}}`.
- [ ] `npm run lint` runs (warnings OK for now).
- [ ] The folder skeleton from Step 5 exists.

---

## Interview talking points

- "Strict TypeScript plus `noUncheckedIndexedAccess` — I treat the compiler as my
  first test suite."
- "The folder tree encodes the architecture: four folders per module map to the
  Clean Architecture layers, so misplaced code is obvious in review."
- "`createApp()` returns the app rather than listening, so integration tests mount
  it in-process with supertest — no ports, fast and deterministic."

Next: [Lesson 02 — Config, errors, logging](02-foundation-config-errors-logging.md).
