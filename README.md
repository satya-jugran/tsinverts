# `tsinverts`

**Zero-metadata, pure-OOP, compile-time type-safe Dependency Injection built natively for TypeScript 7.**

`tsinverts` lets you write clean, framework-free domain classes with standard TypeScript constructors—no `experimentalDecorators`, no `emitDecoratorMetadata`, no `reflect-metadata`, and zero runtime dependencies.

## Highlights

- **Zero Decorator Pollution**: Domain classes never import `tsinverts`. Wire everything cleanly at the Composition Root.
- **Compile-Time Token & Constructor Safety**: `toClass(Ctor, deps)` verifies every constructor parameter's count, order, and assignability at compile time—including inherited constructors and Liskov Substitution (`Token<Derived>` → `Base` / `Interface`).
- **Drift-Free Tuple Factories**: `toFactory((cfg, log) => ..., [ConfigToken, LoggerToken])` infers callback parameter types directly from the dependency tuple.
- **Seamless OOP Polymorphism**: Uniform `Token<T>` across interfaces, abstract classes (instantiation blocked at compile time), base/derived classes, covariant `toAlias`, multi-bindings (`bindMany`), and stackable per-token `decorate`.
- **Explicit Lifecycle & Disposal**: `Singleton`, `Scoped`, and `Transient` lifetimes; startup & runtime captive-dependency prevention; cascading child-scope disposal; deterministic LIFO teardown via ES `Symbol.dispose` / `Symbol.asyncDispose` (`using` / `await using`) and `.onDispose(...)`.
- **Per-Scope External Context**: Declare runtime request slots with `bindExternal()` and provide them per scope via `createScope((s) => s.provide(...))` without losing static graph validation.
- **TypeScript 7 Native**: Pure ESM, zero runtime dependencies, 100% compatible with `erasableSyntaxOnly`, `isolatedDeclarations`, `verbatimModuleSyntax`, and `strict` defaults.

## Installation

Works with any package manager (`npm`, `pnpm`, `yarn`, `bun`, or `deno`):

```bash
npm install tsinverts
# or
pnpm add tsinverts
# or
yarn add tsinverts
# or
bun add tsinverts
```

## Quick Example

```ts
import { ContainerBuilder, ServiceModule, Token } from "tsinverts";

// 1. Domain layer — plain TypeScript, zero tsinverts imports
interface Logger {
  info(message: string): void;
}

abstract class PaymentGateway {
  abstract charge(cents: number): Promise<string>;
}

class StripeGateway extends PaymentGateway implements AsyncDisposable {
  readonly #apiKey: string;
  constructor(apiKey: string) {
    super();
    this.#apiKey = apiKey;
  }
  override async charge(cents: number): Promise<string> {
    return `stripe_${this.#apiKey.slice(0, 4)}_${cents}`;
  }
  async [Symbol.asyncDispose](): Promise<void> {
    // release sockets / flush telemetry
  }
}

class OrderService {
  readonly #gateway: PaymentGateway;
  readonly #logger: Logger;

  constructor(gateway: PaymentGateway, logger: Logger) {
    this.#gateway = gateway;
    this.#logger = logger;
  }

  async placeOrder(cents: number): Promise<string> {
    this.#logger.info(`Charging ${cents} cents`);
    return await this.#gateway.charge(cents);
  }
}

// 2. Typed tokens
const ApiKeyToken = Token.create<string>("StripeApiKey");
const LoggerToken = Token.create<Logger>("Logger");
const StripeToken = Token.create<StripeGateway>("StripeGateway");
const GatewayToken = Token.create<PaymentGateway>("PaymentGateway");
const OrderServiceToken = Token.create<OrderService>("OrderService");

// 3. Modular Composition Root
class BillingModule extends ServiceModule {
  override configure(builder: ContainerBuilder): void {
    builder
      .bind(StripeToken)
      .toFactory((key) => new StripeGateway(key), [ApiKeyToken])
      .asSingleton();

    // Covariant alias: abstract token shares the exact same concrete singleton
    builder.bind(GatewayToken).toAlias(StripeToken);

    // Compile-time verified: OrderService expects (PaymentGateway, Logger)
    builder
      .bind(OrderServiceToken)
      .toClass(OrderService, [GatewayToken, LoggerToken])
      .asScoped();
  }
}

// 4. Build (validates missing deps, cycles & captive deps) and run with explicit scopes
await using container = new ContainerBuilder()
  .bind(ApiKeyToken)
  .toValue("sk_live_1234")
  .done()
  .bind(LoggerToken)
  .toValue({ info: (m) => console.log(m) })
  .done()
  .registerModule(new BillingModule())
  .build();

await using scope = container.createScope();
const receipt = await scope.resolve(OrderServiceToken).placeOrder(1999);
console.log(receipt);
```

## Documentation

- [Getting Started](./docs/getting-started.md) — Installation, TypeScript 7 config, and first container & scope
- [Core Concepts & OOP Polymorphism](./docs/core-concepts.md) — Tokens, descriptors, providers, interfaces, abstract/base/derived classes, and modules
- [Lifecycles & Explicit Disposal](./docs/lifecycles-and-disposal.md) — Lifetimes, `using` / `await using`, cascading scopes, captive dependencies, and async deduplication
- [Advanced Patterns](./docs/advanced-patterns.md) — `bindExternal`, per-token `decorate`, `ResolutionInterceptor`, graph validation, and Mermaid inspection
- [Testing Guide](./docs/testing-guide.md) — Adapter overrides, isolated test scopes, and compile-time type testing
- [API Reference](./docs/api-reference.md) — Complete reference of exported classes, methods, options, and `DiError` types

## Runnable Examples

- [`examples/basic-oop.ts`](./examples/basic-oop.ts) — Interfaces, abstract/base/derived classes, covariant aliases, multi-bindings, and Mermaid graph output
- [`examples/http-request-scopes.ts`](./examples/http-request-scopes.ts) — Concurrent request scopes, `bindExternal` context, stacked decorators, nested transaction scopes, and `await using` disposal

## License

MIT
