# Lesson 03 — Database with Prisma (Postgres + Migrations)

**Goal:** stand up PostgreSQL in Docker, model the schema with Prisma, run your
first migration, and understand why the Prisma model is *not* your domain entity.

Reference the full schema design in
[`docs/reference/data-model.md`](../reference/data-model.md) while you work.

---

## Concepts

- **Relational DB + migrations is required.** Migrations are versioned, reviewable
  SQL — the DB schema lives in git and every environment rebuilds identically.
- **Prisma model ≠ domain entity.** Prisma generates types that mirror your tables.
  Those are a *persistence* concern. Your domain entities (Lesson 04) are separate
  and richer. The repository (Lesson 05) maps between them. Keep the seam.
- **Transactions matter here.** The quota deduction (Lesson 08) must be atomic and
  concurrency-safe; Postgres row locking (`SELECT ... FOR UPDATE`) is how. Choosing
  a real relational DB (not a document store) is partly *because* of this.

---

## Step 1 — Postgres in Docker

`docker-compose.yml` at the repo root:

```yaml
services:
  db:
    image: postgres:16
    environment:
      POSTGRES_USER: ggi
      POSTGRES_PASSWORD: ggi
      POSTGRES_DB: ggi
    ports: ['5432:5432']
    volumes: ['pgdata:/var/lib/postgresql/data']
volumes:
  pgdata:
```

```bash
docker compose up -d
docker compose ps         # db should be "running"/"healthy"
```

Your `DATABASE_URL` (already in `.env`) points at it:
`postgresql://ggi:ggi@localhost:5432/ggi?schema=public`.

## Step 2 — Initialize Prisma

```bash
npx prisma init --datasource-provider postgresql
```

This creates `prisma/schema.prisma`. Replace its body with the models below (built
straight from the data-model reference). Type it out — you'll be asked about it.

```prisma
generator client {
  provider = "prisma-client-js"
}
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum Role { user admin }
enum Tier { basic pro enterprise }
enum BillingCycle { monthly yearly }
enum SubStatus { active inactive cancelled }
enum PaymentStatus { success failed }
enum QuotaSource { free subscription }

model User {
  id              String   @id @default(uuid())
  authProviderSub String   @unique                 // 'sub' from the IdP
  email           String   @unique
  role            Role     @default(user)
  createdAt       DateTime @default(now())
  interactions    ChatInteraction[]
  subscriptions   Subscription[]
  freeUsage       MonthlyFreeUsage[]
}

model MonthlyFreeUsage {
  id        String @id @default(uuid())
  userId    String
  period    String                                 // "YYYY-MM" (UTC)
  usedCount Int    @default(0)
  user      User   @relation(fields: [userId], references: [id])
  @@unique([userId, period])
}

model ChatInteraction {
  id         String   @id @default(uuid())
  userId     String
  question   String
  answer     String
  tokenUsage Int
  requestId  String
  createdAt  DateTime @default(now())
  user       User     @relation(fields: [userId], references: [id])
  @@index([userId, createdAt])
}

model Subscription {
  id                String       @id @default(uuid())
  userId            String
  tier              Tier
  maxMessages       Int?                            // null = unlimited (enterprise)
  remainingMessages Int?                            // null = unlimited
  price             Decimal      @db.Decimal(10, 2)
  billingCycle      BillingCycle
  autoRenew         Boolean      @default(true)
  status            SubStatus    @default(active)
  startDate         DateTime
  endDate           DateTime
  renewalDate       DateTime
  createdAt         DateTime     @default(now())
  user              User         @relation(fields: [userId], references: [id])
  payments          PaymentAttempt[]
  @@index([userId, status])
  @@index([status, renewalDate])
}

model PaymentAttempt {
  id             String        @id @default(uuid())
  subscriptionId String
  amount         Decimal       @db.Decimal(10, 2)
  status         PaymentStatus
  reason         String?
  attemptedAt    DateTime      @default(now())
  subscription   Subscription  @relation(fields: [subscriptionId], references: [id])
}

model QuotaLedger {
  id                String      @id @default(uuid())
  userId            String
  chatInteractionId String
  source            QuotaSource
  subscriptionId    String?
  period            String?
  createdAt         DateTime    @default(now())
}

model UsedNonce {
  jti       String   @id
  expiresAt DateTime
}
```

## Step 3 — Create the database and first migration

```bash
npx prisma migrate dev --name init
```

This: generates SQL under `prisma/migrations/`, applies it to your Postgres, and
regenerates the typed client. **Commit the migration folder** — it's part of the
deliverable ("relational database with migrations").

```bash
npx prisma studio        # optional: browse tables in the browser
```

## Step 4 — A single Prisma client (`src/shared/db/prisma.ts`)

One client for the whole process (never `new PrismaClient()` per request):

```ts
import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient();

export async function pingDb(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
```

> Make `DATABASE_URL` required now: in `src/config/env.ts` change
> `DATABASE_URL: z.string().url()` (drop `.optional()`), so the app won't boot
> without a DB.

## Step 5 — Seed script (`scripts/seed.ts`)

Create a couple of known users so you can log in during manual testing. Auth is
external, so a "user" here is just a row keyed by the IdP `sub`.

```ts
import { prisma } from '../src/shared/db/prisma';

async function main() {
  await prisma.user.upsert({
    where: { authProviderSub: 'dev|admin' },
    update: {},
    create: { authProviderSub: 'dev|admin', email: 'admin@ggi.local', role: 'admin' },
  });
  await prisma.user.upsert({
    where: { authProviderSub: 'dev|user' },
    update: {},
    create: { authProviderSub: 'dev|user', email: 'user@ggi.local', role: 'user' },
  });
  // eslint-disable-next-line no-console
  console.log('seeded');
}
main().finally(() => prisma.$disconnect());
```

Add script: `"seed": "tsx scripts/seed.ts"`, then:

```bash
npm run seed
```

## Step 6 — Wire the DB into health check

Update `/health` to actually check the DB (you'll formalize this in Lesson 10):

```ts
import { pingDb } from './shared/db/prisma';
// ...
app.get('/health', async (_req, res) => {
  const db = await pingDb();
  res.status(db ? 200 : 503).json({ data: { status: db ? 'ok' : 'degraded', db } });
});
```

---

## The domain-vs-persistence seam (don't skip this)

Prisma just handed you a `User` type. **Do not** let that type flow into your
business logic. In Lesson 04 you'll define your *own* `User` domain entity, and in
Lesson 05 the repository will map `PrismaUser → domain User`. Why:

- Prisma's `User` is a plain data row; your domain `User` has behavior/invariants.
- If you rename a column, only the mapper changes — not your use cases.
- Your unit tests construct domain entities directly, with no Prisma import.

When an interviewer asks "isn't that mapping boilerplate?" — yes, a little, and
it's a deliberate trade for decoupling and testability. Say exactly that.

---

## Checkpoint

- [ ] `docker compose ps` shows Postgres running.
- [ ] `npx prisma migrate dev` created `prisma/migrations/*` (committed).
- [ ] `npm run seed` inserts the admin + user rows (verify in `prisma studio`).
- [ ] `GET /health` returns `db: true`.

---

## Interview talking points

- "Schema lives in Prisma with versioned migrations in git; every environment
  rebuilds identically."
- "I chose Postgres specifically for row-level locking, because the quota
  deduction has to be atomic under concurrency."
- "Prisma models are a persistence detail; my repositories map them to separate
  domain entities so the DB schema and business rules evolve independently."

Next: [Lesson 04 — The domain layer](04-the-domain-layer.md).
