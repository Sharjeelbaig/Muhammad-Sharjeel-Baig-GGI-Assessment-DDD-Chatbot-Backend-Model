# Lesson 00 — Mental Model: DDD & Clean Architecture

**Goal:** understand the ideas before you type any code, so every later lesson
feels obvious and you can explain your design in the interview.

No code in this lesson — just the mental model and vocabulary. Read it slowly.

---

## 1. The one rule everything else follows

> **Dependencies point inward. The business rules depend on nothing.**

Picture four rings:

```
┌────────────────────────────────────────────────────────┐
│ Frameworks & Drivers   (Express, Prisma, Auth0 SDK)     │  outer
│  ┌──────────────────────────────────────────────────┐  │
│  │ Interface Adapters  (controllers, DTOs, mappers,  │  │
│  │                      repository implementations)   │  │
│  │  ┌────────────────────────────────────────────┐  │  │
│  │  │ Application  (use cases / orchestrators)     │  │  │
│  │  │  ┌──────────────────────────────────────┐  │  │  │
│  │  │  │ Domain  (entities, value objects,     │  │  │  │
│  │  │  │ domain services, policies) — PURE      │  │  │  │  inner
│  │  │  └──────────────────────────────────────┘  │  │  │
│  │  └────────────────────────────────────────────┘  │  │
│  └──────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────┘
```

- **Inner rings never import from outer rings.** The domain must not `import`
  Express, Prisma, or the Auth0 SDK. If you ever type `import ... from 'express'`
  inside a domain file, you broke the rule.
- Outer rings depend on inner ones (a controller calls a use case; a use case uses
  a domain entity). Never the reverse.

The assessment states this directly: *"Business logic must not depend on framework
or transport layers."* This rule is how you satisfy it.

### Why the rule exists (say this in the interview)

- **Testability:** pure domain logic tests in milliseconds with no DB or HTTP.
- **Replaceability:** swap Express for NestJS, or Prisma for TypeORM, without
  touching a single business rule.
- **Focus:** the code that makes money (the rules) isn't tangled with plumbing.

---

## 2. The layers, concretely

| Layer | Contains | Folder | Knows about | Example in this project |
|-------|----------|--------|-------------|-------------------------|
| **Domain** | entities, value objects, domain services, policies, domain errors, **repository interfaces** | `domain/entities/`, `domain/services/`, `domain/policies/`, `domain/repositories/` | nothing external | `Subscription`, `assertOwnerOrAdmin`, `SubscriptionRepository` (interface) |
| **Application** | use cases (a.k.a. interactors) that orchestrate a single operation | `application/` | domain only | `AskQuestion`, `CreateSubscription`, `RunBillingCycle` |
| **Interface adapters** | controllers, request/response DTOs, mappers, **repository implementations** | `controllers/`, `repositories/`, `infrastructure/` | app + domain + a framework | `ChatController`, `PrismaSubscriptionRepository` |
| **Frameworks/drivers** | Express, Prisma client, Auth0 JWKS | `app.ts`, `shared/db/`, `shared/http/` | everything | `app.ts`, `prisma`, `helmet` |

You'll create folders that mirror this exactly in Lesson 01. The folder names are
not cosmetic — the assessment asks for `domain/entities`, `domain/services`,
`domain/policies`, `repositories` and `controllers` by name, so the tree itself is
part of the deliverable.

> Note the two `repositories/` folders. `domain/repositories/` holds the
> **interface** (the domain says what it needs); `<module>/repositories/` holds the
> **Prisma implementation**. Dependency inversion, visible in the file tree.

---

## 3. DDD building blocks (your interview glossary)

Learn these terms cold. Each has a one-line definition and a this-project example.

### Entity
An object defined by its **identity**, not its attributes. Two entities with the
same id are the same thing even if other fields differ; change a field and it's
still the same entity.
- *Example:* `User`, `Subscription`, `ChatInteraction` — each has an `id`.

### Value Object
An object defined by its **values**, with **no identity**. Two value objects with
equal values are interchangeable. They're **immutable** and often enforce their own
validity.
- *Example:* `Money(amount, currency)`, `BillingPeriod(start, end)`, `Email`,
  `Tier`. An `Email` that validates its format on construction can never exist in
  an invalid state.
- *Interview line:* "I push invariants into value objects so illegal states are
  unrepresentable."

### Aggregate & Aggregate Root
A cluster of entities/value objects treated as **one consistency boundary**. You
load, change, and save the whole aggregate through its **root**. Invariants that
span the cluster are enforced at the root.
- *Example:* `Subscription` is an aggregate root; its `PaymentAttempt` history is
  inside its boundary. You don't edit a payment attempt independently — you go
  through the subscription.
- *Rule of thumb:* one repository per aggregate root.

### Domain Service
Business logic that doesn't naturally belong to a single entity/value object —
usually because it spans several.
- *Example:* `QuotaService` decides whether a message is covered by free quota or a
  subscription — that logic touches the user, their free-usage counter, and their
  bundles, so it lives in a service, not on one entity.

### Policy (a.k.a. Specification)
A named, testable business rule — often a yes/no decision or an authorization
check. Keeping it as its own object makes the rule explicit and reusable.
- *Example:* `ChatAccessPolicy.assertCanRead(actor, ownerId)` throws unless the
  actor owns the resource or is an admin. This is how we enforce authorization at
  the **domain** level (the assessment requires authz at *both* controller and
  domain level).

### Repository (Port)
An **interface** that looks like an in-memory collection of one aggregate
(`save`, `findById`, ...). The domain declares it; it says *what* it needs, not
*how* it's stored.
- *Example:* `interface SubscriptionRepository { save(s): Promise<void>; ... }`.
- The database is an implementation detail hidden behind this port.

### Use Case (Application Service / Interactor)
Orchestrates **one** operation end to end: load aggregates via repositories, call
domain logic, save results. Contains no business rules itself — it *coordinates*.
- *Example:* `AskQuestion` = check quota (domain) → call AI client → persist
  interaction → deduct quota, all in a transaction.

### DTO (Data Transfer Object)
The shape of data crossing a boundary — e.g. the validated HTTP request body or
the JSON you return. **DTOs are not domain entities.** You map between them.

### Ubiquitous Language
The shared vocabulary between you and the business, used identically in
conversation and in code. "Bundle", "quota", "renewal", "tier" mean exactly one
thing and appear verbatim as class/method names.

---

## 4. The "three models" trap (crucial, often asked)

The same concept shows up in **three different shapes**, and beginners collapse
them into one. Keep them separate:

1. **DTO** — what the outside world sends/receives (validated, framework-facing).
2. **Domain entity** — the rich object with behavior and invariants (pure).
3. **Persistence model** — how Prisma stores rows (DB-facing).

You **map** between them at the edges:
`DTO → domain (in the controller/use case)` and
`domain ↔ persistence row (in the repository implementation)`.

Why bother? Because each shape changes for different reasons. A DB column rename
shouldn't ripple into your API contract or your business rules. Mapping is the
seam that absorbs change.

> Pragmatic note: for a 48-hour test it's acceptable to let the Prisma model and
> domain entity look similar and keep the mapping thin — but **keep the seam**
> (a mapper function), don't pass Prisma objects into your domain. Explaining that
> trade-off deliberately scores points.

---

## 5. Bounded Contexts → your two modules

A **bounded context** is a boundary within which a term has one precise meaning.
"Chat" and "Subscriptions" are two contexts. The assessment even says: *organize
modules independently: `chat/`, `subscriptions/`.* So each module gets its own
`domain / application / infrastructure / interface` sub-tree and they talk through
narrow, explicit interfaces — not by reaching into each other's tables.

---

## 6. Rich vs Anemic domain (a classic interview question)

- **Anemic model:** entities are just bags of public getters/setters; all logic
  lives in "services" that manipulate them from outside. Common, but it's really
  procedural code wearing OO clothes.
- **Rich model:** entities/value objects own their invariants and expose behavior
  (`subscription.cancel()`, `freeUsage.consume()`), so they can't be put into an
  invalid state.
- **What to say:** "I aim for a rich domain — behavior with the data it guards —
  and use domain services only for logic that spans aggregates."

You'll deliberately write a rich-ish model in Lesson 04.

---

## 7. How this maps onto NestJS (if you choose it)

Same structure, different mechanics:

| This tutorial (Express) | NestJS equivalent |
|---|---|
| plain use-case class you `new` up in a composition root | `@Injectable()` provider + DI container |
| repository interface + manual wiring | provider token + `useClass` binding |
| auth middleware function | `Guard` |
| validation function on a Zod schema | `ValidationPipe` + DTO decorators |
| central error middleware | exception `Filter` |

The **domain and application layers are byte-for-byte the same** either way — which
is exactly the payoff of the architecture. If the interviewer prefers Nest, you can
lift your domain straight across.

---

## 8. Checkpoint (understanding, not code)

Cover the right column and define each from memory:

- Entity vs Value Object → identity vs value; VO is immutable.
- Aggregate root → one consistency boundary, one repository.
- Domain service vs Application use case → cross-entity *rules* vs *orchestration*.
- Port (repository interface) vs Adapter (Prisma impl) → what vs how.
- The dependency rule → inner rings import nothing from outer rings.
- Why business logic mustn't import Express/Prisma → testability + replaceability.

If you can say those out loud, you're ready.

---

## Interview talking points from this lesson

- "I used Clean Architecture / DDD: domain at the center with zero framework
  imports, application use cases orchestrating, and adapters at the edge."
- "Authorization is enforced twice — a controller guard *and* a domain policy — so
  a mistake in the transport layer can't leak data."
- "Repositories are ports declared by the domain; Prisma is just one adapter, which
  is why my unit tests need no database."
- "I separated DTOs, domain entities, and persistence models so a change in one
  doesn't ripple through the others."

Next: [Lesson 01 — Initialize the project](01-initialize-the-project.md).
