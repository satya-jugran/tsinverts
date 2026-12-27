# Core Concepts & OOP Polymorphism

## Typed Tokens (`Token<T>`)

Every dependency in `tsinverts` is identified by a strongly typed `Token<T>` value object backed by a unique `Symbol`:

```ts
import { Token } from "tsinverts";

const HostToken = Token.create<string>("DbHost");
const UserToken = Token.create<string>("DbUser");
// Distinct runtime identities even though both carry `string`
```

## Dependency Descriptors

Use descriptor helpers anywhere you pass a dependency tuple (`toClass`, `toFactory`, `toAsyncFactory`, `decorate`, `decorateFactory`):

| Descriptor | Resolved Type | Behavior |
| :--- | :--- | :--- |
| `MyToken` | `T` | Required dependency (checked by `build()` graph validator). |
| `Token.optional(MyToken)` | `T \| undefined` | Returns `undefined` if unbound or if an external slot was not provided in scope. |
| `Token.many(PluginToken)` | `readonly T[]` | Resolves all `bindMany()` registrations in order (or `[]` if none). |
| `Token.lazy(HeavyToken)` | `() => T` | Scope-pinned deferred synchronous resolver. Breaks sync circular dependencies safely (rejected at `build()` for async targets). |
| `Token.lazyAsync(AsyncToken)` | `() => Promise<T>` | Scope-pinned deferred asynchronous resolver. Breaks async circular dependencies safely. |

## Providers

### Class Provider (`toClass`)

Verifies constructor parameter count, order, and assignability at compile time:

```ts
builder
  .bind(OrderServiceToken)
  .toClass(OrderService, [PaymentGatewayToken, LoggerToken])
  .asScoped();

// Zero-argument classes may omit the dependency tuple
builder.bind(ClockToken).toClass(SystemClock).asSingleton();

// Generic classes: use a TypeScript instantiation expression so constructor params stay concrete
builder.bind(UserBoxToken).toClass(Box<User>, [UserToken]).asScoped();
```

### Drift-Free Tuple Factories (`toFactory` / `toAsyncFactory`)

Factory parameter types are inferred directly from the dependency tuple so declared dependencies and factory inputs can never drift out of sync:

```ts
builder
  .bind(DbPoolToken)
  .toAsyncFactory(
    async (config, logger) => {
      logger.info(`Connecting to ${config.dbUrl}`);
      return await DbPool.connect(config.dbUrl);
    },
    [ConfigToken, LoggerToken],
  )
  .asSingleton();
```

### Dynamic Factories (`toDynamicFactory` / `toAsyncDynamicFactory`)

Escape hatch when dependencies must be chosen dynamically at runtime via `ServiceResolver`. Prefer tuple factories whenever dependencies are statically known so `build()` can validate them upfront.

### Value Provider (`toValue`)

Registers a pre-constructed constant or configuration object (defaults to `Singleton` and `ownedByContainer(false)`):

```ts
builder.bind(ConfigToken).toValue(appConfig);
```

### Covariant Alias Provider (`toAlias`)

Forwards one token to another binding (`TTarget extends T`) without duplicating instances or disposal tracking. `toAlias()` returns a narrow `AliasBindingBuilder` (`.done()` only) because aliases always inherit their target's lifetime and disposal ownership:

```ts
builder.bind(StripeToken).toClass(StripeGateway, [ApiKeyToken]).asSingleton();
builder.bind(PaymentGatewayToken).toAlias(StripeToken); // shares the exact same instance
```

## Seamless OOP Polymorphism

`tsinverts` handles interfaces, abstract classes, base classes, and derived classes through one uniform `Token<T>` primitive with strict Liskov Substitution (LSP):

- **Interfaces**: `Token.create<UserRepository>("UserRepository")` binds to any implementing concrete class.
- **Abstract classes**: `Token.create<PaymentGateway>("PaymentGateway")` binds to concrete subclasses. Passing an `abstract class` to `.toClass(...)` is a **compile-time error**.
- **Base & derived classes**:
  - `toClass` checks `TImpl extends T` and preserves inherited constructor parameter checks even when a derived class declares no constructor of its own.
  - Passing `Token<Derived>` into a constructor expecting `Base` or an interface succeeds (LSP); passing `Token<Base>` where `Derived` is required fails at compile time.
  - `toAlias<TTarget extends T>` allows `BaseToken` or `InterfaceToken` to alias `DerivedToken`, while rejecting contravariant aliases (`DerivedToken -> BaseToken`) at compile time.
  - `bindMany(BaseHandlerToken)` accepts multiple concrete subclasses and injects `readonly BaseHandler[]`.

## Modular Composition (`ServiceModule`)

Organize bindings by bounded context using `ServiceModule` subclasses:

```ts
import { ServiceModule, type ContainerBuilder } from "tsinverts";

export class BillingModule extends ServiceModule {
  override configure(builder: ContainerBuilder): void {
    builder.bind(GatewayToken).toClass(StripeGateway, [ConfigToken]).asSingleton();
    builder.bind(OrderServiceToken).toClass(OrderService, [GatewayToken]).asScoped();
  }
}

const container = new ContainerBuilder()
  .registerModule(new CoreModule())
  .registerModule(new BillingModule())
  .build();
```
