# Lesson 05 — Ports & Adapters (Repositories + Wiring)

**Goal:** connect your pure domain to the real database without letting the
database leak into the domain. You'll define **ports** (interfaces the domain owns)
and **adapters** (Prisma implementations), then wire them together in a
**composition root**.

---

## Concepts

- **Port** = an interface declared by the inner layer describing what it needs
  (`SubscriptionRepository`). The domain depends on the *interface*, never on
  Prisma.
- **Adapter** = an outer-layer class that implements the port using a real
  technology (`PrismaSubscriptionRepository`).
- **Dependency Inversion** = both layers depend on the abstraction (the interface).
  The arrow that would naturally point domain→database is *inverted* to point
  database→interface←domain.
- **Composition Root** = the single place where you `new` up concrete adapters and
  inject them into use cases. In NestJS this is the DI container; here it's one
  explicit file, which is arguably clearer for learning.

---

## Step 1 — Declare the ports (in the domain)

`src/modules/subscriptions/domain/repositories/subscription.repository.ts`:

```ts
import { Subscription } from '../entities/subscription';

export interface SubscriptionRepository {
  save(sub: Subscription): Promise<void>;
  findById(id: string): Promise<Subscription | null>;
  findByUser(userId: string): Promise<Subscription[]>;
  /** Active bundles that still have quota, for the chat quota check. */
  findActiveWithQuota(userId: string): Promise<Subscription[]>;
  /** Subscriptions the billing job should process now. */
  findDueForRenewal(now: Date): Promise<Subscription[]>;
}
```

`src/modules/chat/domain/repositories/chat.repository.ts`:

```ts
import { ChatInteraction } from '../entities/chat-interaction';

export interface ChatRepository {
  save(interaction: ChatInteraction): Promise<void>;
  findByUser(userId: string, page: { limit: number; offset: number }): Promise<ChatInteraction[]>;
}
```

`src/modules/chat/domain/repositories/quota.repository.ts` — the transactional one (Lesson 08
explains the locking). The **port hides the transaction**; the domain just asks for
an atomic operation:

```ts
import { QuotaDecision } from '../services/quota.service';

export interface QuotaRepository {
  /**
   * Atomically: load the user's free-usage + active bundles, decide + deduct one
   * message inside a single DB transaction with row locks, and return which source
   * paid. Returns null if no quota anywhere.
   */
  consumeOne(userId: string, period: string): Promise<QuotaDecision | null>;
}
```

`src/modules/users/domain/repositories/user.repository.ts`:

```ts
import { Role } from '../../../../shared/domain/actor';

export interface DomainUser {
  id: string;
  authProviderSub: string;
  email: string;
  role: Role;
}

export interface UserRepository {
  findByAuthSub(sub: string): Promise<DomainUser | null>;
  /** Just-in-time provisioning on first login. */
  upsertFromToken(input: { sub: string; email: string }): Promise<DomainUser>;
}
```

> Ports live in `domain/repositories/` on purpose: the domain declares its needs.
> Adapters live one layer out in `<module>/repositories/`. Same word, two layers —
> and that is the point: the interface belongs to the domain, the Prisma class
> belongs to infrastructure, and the dependency rule is something you can *see* in
> the tree.

## Step 2 — Implement the adapters (Prisma, in `<module>/repositories/`)

`src/modules/subscriptions/repositories/prisma-subscription.repository.ts`:

```ts
import { PrismaClient, Prisma } from '@prisma/client';
import { SubscriptionRepository } from '../domain/repositories/subscription.repository';
import { Subscription } from '../domain/entities/subscription';
import { Tier } from '../domain/entities/tier';

// --- the mapper: persistence row <-> domain entity (the seam from Lesson 03) ---
// Prisma's generated enums are the same string-literal unions as the domain's
// (TierName / BillingCycle / SubStatus), so no casts are needed — and a schema
// drift would surface here as a compile error instead of being silently cast away.
type Row = Prisma.SubscriptionGetPayload<object>;

function toDomain(r: Row): Subscription {
  return Subscription.rehydrate({
    id: r.id,
    userId: r.userId,
    tier: Tier.of(r.tier),
    billingCycle: r.billingCycle,
    autoRenew: r.autoRenew,
    status: r.status,
    remainingMessages: r.remainingMessages,
    price: Number(r.price),
    startDate: r.startDate,
    endDate: r.endDate,
    renewalDate: r.renewalDate,
  });
}

export class PrismaSubscriptionRepository implements SubscriptionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async save(sub: Subscription): Promise<void> {
    const s = sub.toSnapshot();
    await this.prisma.subscription.upsert({
      where: { id: s.id },
      create: {
        id: s.id, userId: s.userId, tier: s.tier.name, maxMessages: s.tier.maxMessages,
        remainingMessages: s.remainingMessages, price: s.price, billingCycle: s.billingCycle,
        autoRenew: s.autoRenew, status: s.status,
        startDate: s.startDate, endDate: s.endDate, renewalDate: s.renewalDate,
      },
      update: {
        remainingMessages: s.remainingMessages, autoRenew: s.autoRenew, status: s.status,
        startDate: s.startDate, endDate: s.endDate, renewalDate: s.renewalDate,
      },
    });
  }

  async findById(id: string) {
    const r = await this.prisma.subscription.findUnique({ where: { id } });
    return r ? toDomain(r) : null;
  }
  async findByUser(userId: string) {
    const rows = await this.prisma.subscription.findMany({ where: { userId } });
    return rows.map(toDomain);
  }
  async findActiveWithQuota(userId: string) {
    const rows = await this.prisma.subscription.findMany({
      where: {
        userId, status: 'active', endDate: { gt: new Date() },
        OR: [{ remainingMessages: null }, { remainingMessages: { gt: 0 } }],
      },
      orderBy: [{ startDate: 'desc' }, { renewalDate: 'desc' }],
    });
    return rows.map(toDomain);
  }
  async findDueForRenewal(now: Date) {
    const rows = await this.prisma.subscription.findMany({
      where: { status: 'active', renewalDate: { lte: now } },
    });
    return rows.map(toDomain);
  }
}
```

The **only** place Prisma appears is in `<module>/repositories/` (plus
`shared/db`). Your domain and use cases never see it. Verify it at any time:

```bash
grep -rl "@prisma/client" src/
```

Every hit must be a `repositories/` file or `shared/db/prisma.ts`. A hit anywhere
under `domain/` means the dependency rule is broken. (The `QuotaRepository`
adapter is special — it holds the transaction — and you'll write it in Lesson 08.)

## Step 3 — The composition root (`src/composition-root.ts`)

One file that builds concrete instances and hands them to use cases. This is your
hand-rolled DI container — explicit and greppable.

```ts
import { prisma } from './shared/db/prisma';
import { PrismaSubscriptionRepository } from './modules/subscriptions/repositories/prisma-subscription.repository';
import { PrismaChatRepository } from './modules/chat/repositories/prisma-chat.repository';
import { PrismaQuotaRepository } from './modules/chat/repositories/prisma-quota.repository';
import { PrismaUserRepository } from './modules/users/repositories/prisma-user.repository';
import { MockOpenAiClient } from './modules/chat/infrastructure/mock-openai';
import { MockPaymentGateway } from './modules/subscriptions/infrastructure/mock-payment-gateway';
// ...use cases imported here...

export function buildContainer() {
  // adapters
  const subscriptions = new PrismaSubscriptionRepository(prisma);
  const chats = new PrismaChatRepository(prisma);
  const quota = new PrismaQuotaRepository(prisma);
  const users = new PrismaUserRepository(prisma);
  const ai = new MockOpenAiClient();
  const payments = new MockPaymentGateway();

  // use cases (built in later lessons) — wire ports into them here
  // const askQuestion = new AskQuestion(quota, chats, ai);
  // const createSubscription = new CreateSubscription(subscriptions);
  // ...

  return { subscriptions, chats, quota, users, ai, payments /*, askQuestion, ... */ };
}

export type Container = ReturnType<typeof buildContainer>;
```

`app.ts` receives the container (or builds it) and passes the relevant use cases
into each router. Because everything flows through interfaces, your tests can build
the *same* container with fake adapters — no DB.

## Step 4 — Why this shape pays off (and what to say)

- **Swap storage** by writing a new adapter class; nothing else changes.
- **Unit-test the domain/use cases** with in-memory fakes implementing the same
  ports (you'll do exactly this in Lesson 11).
- **One repository per aggregate root** (`SubscriptionRepository`,
  `ChatRepository`) keeps consistency boundaries clear.

Example in-memory fake you'll reuse in tests (`test/fakes/`). Methods that do no
real awaiting return a resolved promise rather than being `async` for its own sake
— the lint rule `require-await` will tell you off otherwise:

```ts
export class InMemorySubscriptionRepository implements SubscriptionRepository {
  private store = new Map<string, Subscription>();

  save(s: Subscription): Promise<void> {
    this.store.set(s.id, s);
    return Promise.resolve();
  }
  findById(id: string): Promise<Subscription | null> {
    return Promise.resolve(this.store.get(id) ?? null);
  }
  findByUser(userId: string): Promise<Subscription[]> {
    return Promise.resolve([...this.store.values()].filter((s) => s.userId === userId));
  }
  async findActiveWithQuota(userId: string): Promise<Subscription[]> {
    return (await this.findByUser(userId)).filter((s) => s.hasQuota());
  }
  findDueForRenewal(now: Date): Promise<Subscription[]> {
    return Promise.resolve([...this.store.values()].filter((s) => s.renewalDate <= now));
  }
}
```

Same interface, no Prisma — that's the whole point of ports.

---

## Checkpoint

- [ ] Repository **interfaces** (ports) live under `modules/*/domain/repositories/`.
- [ ] Prisma **implementations** (adapters) live under `modules/*/repositories/`
      and are the only files importing `@prisma/client` (besides `shared/db`) —
      `grep -rl "@prisma/client" src/` proves it.
- [ ] Nothing under any `domain/` folder imports express, prisma, or an SDK.
- [ ] `buildContainer()` compiles (stub the use-case lines until later lessons).
- [ ] You can write an in-memory fake for a repo from memory.

---

## Interview talking points

- "Repositories are ports the domain declares; Prisma is one adapter. Dependency
  inversion means both sides depend on the interface."
- "There's a single composition root that wires adapters into use cases — explicit
  DI. In NestJS this would be the module providers."
- "Because everything is behind interfaces, my domain tests run with in-memory
  fakes and no database — fast and deterministic."

Next: [Lesson 06 — Authentication & security](06-authentication-and-security.md).
