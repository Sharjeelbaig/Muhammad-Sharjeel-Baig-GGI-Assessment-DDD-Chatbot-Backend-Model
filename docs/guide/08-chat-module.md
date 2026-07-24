# Lesson 08 — Chat Module (mock AI + atomic quota)

**Goal:** build the chat feature end to end — a mocked OpenAI client, the
**atomic, concurrency-safe** quota deduction (the hardest correctness item in the
whole assessment), the use case, and the controller.

Design reference: [`docs/reference/api-reference.md`](../reference/api-reference.md).

---

## Concepts

- **The quota deduction must be atomic under concurrency.** If a user with 1
  message left fires 10 requests at once, **exactly one** must succeed. This is a
  classic race; the fix is a database transaction + row locking, not application
  code cleverness.
- **Free first, then the "latest remaining quota" bundle, else typed error.**
  (Decision logic lives in `QuotaService`, Lesson 04; the *transaction* lives in
  the repository adapter.)
- **Persist everything.** question, answer, token usage, request metadata — plus a
  ledger row recording which source paid (audit + supports "preserve history").

---

## Step 1 — The mocked OpenAI client (`infrastructure/mock-openai.ts`)

Behind an interface so a real client could drop in later:

```ts
export interface AiClient {
  complete(question: string): Promise<{ answer: string; tokensUsed: number }>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;

export class MockOpenAiClient implements AiClient {
  async complete(question: string): Promise<{ answer: string; tokensUsed: number }> {
    await sleep(rand(200, 1200)); // simulate API latency (required)
    const tokensUsed = Math.ceil(question.length / 4) + rand(50, 300); // mocked usage
    return { answer: `Mocked answer to: "${question.slice(0, 80)}"`, tokensUsed };
  }
}
```

## Step 2 — The atomic quota repository (`repositories/prisma-quota.repository.ts`)

This is the heart. It runs a single transaction that: tries free quota with a
conditional upsert, else **locks** the best candidate subscription row with
`SELECT ... FOR UPDATE SKIP LOCKED`, decrements it, and returns which source paid.

```ts
import { PrismaClient, Prisma } from '@prisma/client';
import { QuotaRepository } from '../domain/repositories/quota.repository';
import { QuotaDecision } from '../domain/services/quota.service';

export class PrismaQuotaRepository implements QuotaRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async consumeOne(userId: string, period: string): Promise<QuotaDecision | null> {
    return this.prisma.$transaction(
      async (tx) => {
        // 1) FREE: atomic conditional increment (only if < 3)
        const free = await tx.$queryRaw<{ used_count: number }[]>(Prisma.sql`
          INSERT INTO "MonthlyFreeUsage" (id, "userId", period, "usedCount")
          VALUES (gen_random_uuid(), ${userId}, ${period}, 1)
          ON CONFLICT ("userId", period)
          DO UPDATE SET "usedCount" = "MonthlyFreeUsage"."usedCount" + 1
          WHERE "MonthlyFreeUsage"."usedCount" < 3
          RETURNING "usedCount" AS used_count
        `);
        if (free.length > 0) return { source: 'free' } as QuotaDecision;

        // 2) SUBSCRIPTION: lock the best candidate row, then decrement it
        const rows = await tx.$queryRaw<{ id: string; remaining_messages: number | null }[]>(Prisma.sql`
          SELECT id, "remainingMessages" AS remaining_messages
          FROM "Subscription"
          WHERE "userId" = ${userId}
            AND status IN ('active', 'cancelled')   -- cancelled still serves until endDate
            AND "endDate" > now()
            AND ("remainingMessages" IS NULL OR "remainingMessages" > 0)
          ORDER BY "startDate" DESC, "renewalDate" DESC, "createdAt" DESC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        `);
        const picked = rows[0];
        if (!picked) return null; // no quota anywhere

        if (picked.remaining_messages !== null) {
          // guard against underflow even under races
          const updated = await tx.$executeRaw(Prisma.sql`
            UPDATE "Subscription"
            SET "remainingMessages" = "remainingMessages" - 1
            WHERE id = ${picked.id} AND "remainingMessages" > 0
          `);
          if (updated === 0) return null; // lost a race — nothing left
        }
        // (enterprise: remaining is null, nothing to decrement)

        return { source: 'subscription', subscriptionId: picked.id } as unknown as QuotaDecision;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }
}
```

Why this is correct under concurrency:

- The **free** path uses a single `INSERT ... ON CONFLICT ... WHERE used_count < 3`
  — the database evaluates the condition atomically; two concurrent 3rd-and-4th
  messages can't both win.
- The **subscription** path takes a **row lock** (`FOR UPDATE`) so only one
  transaction owns the chosen row at a time; `SKIP LOCKED` means a parallel request
  moves on to the next candidate instead of blocking. The `WHERE "remainingMessages"
  > 0` on the UPDATE is a final underflow backstop.

> Adjust the `QuotaDecision` shape if you prefer to return the full entity; here we
> return the id to keep the transaction lean. Reconcile the type with Lesson 04.

## Step 3 — The use case (`application/ask-question.ts`)

Pure orchestration: decide+deduct quota, call the AI, persist. No SQL here.

```ts
import { Actor } from '../../../shared/domain/actor';
import { QuotaRepository } from '../domain/repositories/quota.repository';
import { ChatRepository } from '../domain/repositories/chat.repository';
import { AiClient } from '../infrastructure/mock-openai';
import { MonthlyFreeUsage } from '../domain/entities/monthly-free-usage';
import { ChatInteraction } from '../domain/entities/chat-interaction';
import { QuotaExceededError } from '../../../shared/errors/app-error';
import { getContext } from '../../../shared/logging/context';

export class AskQuestion {
  constructor(
    private readonly quota: QuotaRepository,
    private readonly chats: ChatRepository,
    private readonly ai: AiClient,
  ) {}

  async execute(actor: Actor, question: string) {
    const period = MonthlyFreeUsage.periodOf(new Date());

    // atomic deduction BEFORE calling the AI, so we never give away free work
    const decision = await this.quota.consumeOne(actor.id, period);
    if (!decision) throw new QuotaExceededError({ freeRemaining: 0 });

    const { answer, tokensUsed } = await this.ai.complete(question);

    const interaction = ChatInteraction.create({
      userId: actor.id,
      question,
      answer,
      tokenUsage: tokensUsed,
      requestId: getContext()?.requestId ?? 'unknown',
    });
    await this.chats.save(interaction);

    return {
      interactionId: interaction.id,
      answer,
      tokensUsed,
      quotaSource: decision.source,
    };
  }
}
```

> Order matters: **deduct first, then generate.** If generation fails you can
> refund (out of scope here), but you never generate a paid answer without having
> secured the quota.

## Step 4 — Controller + router (`controllers/chat.router.ts`)

Thin: validate → call use case → envelope. Ownership enforced in the history route.

```ts
import { Router } from 'express';
import { validateBody } from '../../../shared/validation/validate';
import { AskQuestionDto } from './dto';
import { requireRole } from '../../../shared/security/rbac';
import { assertOwnerOrAdmin } from '../../../shared/domain/policies/ownership.policy';
import { chatLimiter } from '../../../shared/http/rate-limit';
import { ok } from '../../../shared/http/response';
import sanitizeHtml from 'sanitize-html';
import { Container } from '../../../composition-root';

export function chatRouter(c: Container): Router {
  const r = Router();

  r.post('/chat', chatLimiter, validateBody(AskQuestionDto), async (req, res, next) => {
    try {
      const question = sanitizeHtml(req.body.question, { allowedTags: [], allowedAttributes: {} });
      const result = await c.askQuestion.execute(req.actor!, question);
      ok(res, result);
    } catch (e) { next(e); }
  });

  r.get('/chat/history', async (req, res, next) => {
    try {
      const targetUserId = (req.query.userId as string) ?? req.actor!.id;
      assertOwnerOrAdmin(req.actor!, targetUserId); // domain-level authz
      const limit = Math.min(Number(req.query.limit ?? 20), 100);
      const offset = Number(req.query.offset ?? 0);
      const items = await c.chats.findByUser(targetUserId, { limit, offset });
      ok(res, { items });
    } catch (e) { next(e); }
  });

  return r;
}
```

Add `askQuestion` to the composition root:

```ts
const askQuestion = new AskQuestion(quota, chats, ai);
return { /* ...adapters..., */ askQuestion, chats };
```

Mount it in `app.ts`:

```ts
app.use('/api/v1', chatRouter(container));
```

## Step 5 — Manual smoke test

Use the `mint-token` helper (Lesson 11 builds it) to get a token + DPoP proof, then:

```bash
curl -X POST http://localhost:3000/api/v1/chat \
  -H "Authorization: DPoP $TOKEN" -H "DPoP: $PROOF" \
  -H "Content-Type: application/json" \
  -d '{"question":"hello"}'
```

First 3 calls in a month → `quotaSource: "free"`. 4th with no subscription →
`402 QUOTA_EXCEEDED`.

---

## Checkpoint

- [ ] 1st–3rd message this month return `quotaSource: "free"`.
- [ ] 4th (no subscription) returns `402 QUOTA_EXCEEDED` (typed).
- [ ] With a Basic bundle, message 4 deducts from it; `remainingMessages` drops.
- [ ] Enterprise never blocks and never decrements.
- [ ] (Lesson 11) 10 parallel requests on quota=1 → exactly one `200`.
- [ ] Each success wrote a `ChatInteraction` row with tokens + requestId.

---

## Interview talking points

- "Quota deduction is a single Postgres transaction. Free uses an atomic
  `INSERT ... ON CONFLICT ... WHERE used_count < 3`; paid takes a `SELECT ... FOR
  UPDATE SKIP LOCKED` row lock and a guarded decrement — so exactly one of N
  concurrent requests can consume the last message."
- "I deduct before calling the AI, so I never hand out a paid completion without
  having secured the quota."
- "The 'which bundle pays' decision is pure domain logic in `QuotaService`; the
  transaction is an infrastructure concern in the repository — the two are cleanly
  separated."
- "Monthly free reset is implicit: usage is keyed by `YYYY-MM`, so a new month is a
  fresh counter — no cron required for correctness."

Next: [Lesson 09 — Subscription module](09-subscription-module.md).
