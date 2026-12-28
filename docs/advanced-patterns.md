# Advanced Patterns

## Per-Scope External Context (`bindExternal`)

Runtime values unavailable at startup (HTTP request metadata, `AbortSignal`, authenticated principal, transaction handle) can be declared as typed external slots:

```ts
builder.bindExternal(RequestContextToken).asScoped();
```

Supply the value when creating a scope:

```ts
await using scope = container.createScope((s) => {
  s.provide(RequestContextToken, { requestId: "req-42", userId: "u-9" });
});
```

- External slots participate in startup graph validation (so a `Singleton` depending on a scoped external slot is caught at `build()`).
- Child scopes inherit ancestor external values and may shadow them locally.
- **Decorated `Scoped` external slots (strict per-scope rule):** When a `bindExternal().asScoped()` token is decorated, raw external values still inherit from ancestor scopes (and any raw `onDispose` hook still runs once on the providing scope), while the **decorated wrapper is always resolved, cached, and disposed per resolving `Scope`** — never shared from a parent scope or cached on the root `Container`. This guarantees zero cross-scope state leakage even when decorators depend on `Scoped` services or opaque `toDynamicFactory()` providers.
- Resolving an unprovided external slot throws `ExternalBindingNotProvidedError` (while `Token.optional(ExternalToken)` cleanly resolves to `undefined`).
- Passing a non-external token to `s.provide(...)` throws `InvalidBindingError`; use `s.tryProvide(token, value)` or `s.hasExternal(token)` when wiring generic middleware/request-scope helpers.
- Root `Singleton` external slots can be provided via `builder.build({ configureRoot: (s) => s.provide(EnvToken, env) })`.

## Built-in `ScopeFactoryToken` & Idempotent Module Defaults (`tryBind`)

Singletons such as HTTP adapters, message consumers, or background workers can inject `ScopeFactoryToken` directly without registering it manually (and `ScopeFactoryToken` also supports `decorate*()`, `toAlias()`, and `override()`):

```ts
import { ScopeFactoryToken, type ScopeFactory } from "tsinverts";

class WorkerHost {
  readonly #scopes: ScopeFactory;
  constructor(scopes: ScopeFactory) {
    this.#scopes = scopes;
  }
  async handleJob(ctx: RequestContext): Promise<void> {
    await using scope = this.#scopes.createScope((s) => {
      s.tryProvide(RequestContextToken, ctx);
    });
    // resolve scoped handlers...
  }
}
```

Shared `ServiceModule`s can register safe defaults using `builder.tryBind(token)` and `builder.tryBindExternal(token)`. Across modules using `tryBind`, registration is order-independent (first registration wins), and application-level `bind()` calls registered *before* a default module are preserved without throwing `DuplicateBindingError`. Calling `bind()` *after* a module already bound the token still throws `DuplicateBindingError` — register app bindings first or use `override()`.

## Per-Token OOP Decoration (`decorate` / `decorateFactory`)

Wrap any interface, abstract class, or concrete service with stackable decorators without touching the underlying class:

```ts
builder.bind(UserRepoToken).toClass(PostgresUserRepo, [DbToken]).asScoped();
builder.decorate(UserRepoToken, CachingUserRepo, [CacheToken]);
builder.decorate(UserRepoToken, MetricsUserRepo, [MetricsToken]);
```

- Compile-time verified: the decorator class's first constructor parameter must accept `T`, its return type must be assignable to `T`, and all extra parameters are checked against the trailing dependency tuple.
- Order-independent with respect to `bind()`: a module may call `decorate()` before another module calls `bind()`.
- Stacked decorators inherit the target binding's lifetime, participate in graph validation, and dispose in strict LIFO order (outer decorator before inner instance).
- Use `decorateFactory()` or `decorateAsyncFactory()` for lightweight function-based wrapping.

## Scope-Pinned `Token.lazy(...)` & `Token.lazyAsync(...)`

`Token.lazy(TargetToken)` (`() => T`) and `Token.lazyAsync(TargetToken)` (`() => Promise<T>`) break circular dependencies or defer expensive creation:

- Unlike naive containers, both lazy thunks are **pinned to the owning scope** of the service they were injected into.
- Invoking a thunk resolves inside that exact scope and throws/rejects with `DisposedScopeError` if that scope has already been disposed.
- Synchronous `Token.lazy(AsyncToken)` targeting an async dependency is rejected eagerly during `build()` with `AsyncResolutionRequiredError`—use `Token.lazyAsync(AsyncToken)` instead.
- `Singleton -> Token.lazy(Scoped)` and `Singleton -> Token.lazyAsync(Scoped)` are both rejected as captive dependencies during `build()`.

## Cross-Cutting Interceptors (`ResolutionInterceptor`)

Attach a Chain-of-Responsibility interceptor to log, profile, or trace every resolution:

```ts
const timingInterceptor: ResolutionInterceptor = {
  intercept(invocation, next) {
    const start = performance.now();
    const value = next();
    console.log(`${invocation.token.name} resolved in ${(performance.now() - start).toFixed(2)}ms`);
    return value;
  },
};

const container = new ContainerBuilder()
  .addInterceptor(timingInterceptor)
  .registerModule(new AppModule())
  .build();
```

Implement optional `interceptAsync` for async-specific timing or spans; if omitted, `intercept` acts as a seamless fallback.

## Graph Validation & Mermaid Introspection

Inspect validation issues programmatically without throwing:

```ts
const report = builder.validate();
if (!report.valid) {
  for (const issue of report.issues) {
    console.error(`[${issue.code}] ${issue.message}`);
  }
}
```

Generate a live Mermaid dependency diagram from any built container:

```ts
const snapshot = container.inspect();
console.log(snapshot.toMermaid());
```
