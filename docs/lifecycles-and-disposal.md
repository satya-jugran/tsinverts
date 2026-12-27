# Lifecycles & Explicit Resource Disposal

## Lifetimes

`tsinverts` provides three explicit lifetimes via the `Lifetime` constant (or fluent shortcuts `.asSingleton()`, `.asScoped()`, `.asTransient()`):

| Lifetime | Caching Boundary | Disposal Owner | Typical Use Case |
| :--- | :--- | :--- | :--- |
| `Lifetime.Singleton` | One instance per root `Container` | Root `Container` | Connection pools, HTTP clients, immutable config, stateless loggers |
| `Lifetime.Scoped` | One instance per `Scope` | Creating `Scope` | Request context, DB session / Unit of Work, per-request caches |
| `Lifetime.Transient` | New instance per resolution | Resolving `Scope` (default) | Lightweight stateful helpers, per-operation handles |

### Transient Ownership & Singleton Safety
- Disposable `Transient` instances are **tracked and disposed by default** by the resolving `Scope`. Call `.ownedByContainer(false)` when the caller intentionally assumes disposal responsibility.
- When a `Singleton` creates a `Transient` dependency during its first resolution (even if triggered inside a request scope), `tsinverts` tracks that `Transient` on the **root `Container`** so closing the request scope never prematurely disposes a singleton's dependency.

## Captive Dependency Prevention

A **captive dependency** occurs when a longer-lived service (`Singleton`) retains a shorter-lived service (`Scoped`). `tsinverts` rejects captive dependencies both **at startup during `build()`** and **at runtime** (including dynamic factories), across:
- Direct edges (`Singleton -> Scoped`)
- Transitive chains (`Singleton -> Transient -> Scoped`)
- Aliases and decorators (`Singleton -> Alias -> Scoped`)
- External scoped slots (`Singleton -> ExternalScoped`)
- Lazy references (`Singleton -> Token.lazy(Scoped)`)

## Explicit Resource Management (`using` / `await using`)

Both `Container` and `Scope` implement ES `Disposable` (`[Symbol.dispose]`) and `AsyncDisposable` (`[Symbol.asyncDispose]`), plus `.dispose()` and `.disposeAsync()`:

```ts
await using container = new ContainerBuilder()
  .registerModule(new AppModule())
  .build();

async function handleRequest() {
  await using scope = container.createScope();
  const svc = scope.resolve(OrderServiceToken);
  return await svc.run();
} // Scoped & owned Transient instances disposed here in strict LIFO order
```

### How Resources Are Disposed

1. **Standard Protocols**: Any container-owned instance implementing `[Symbol.dispose]()` or `[Symbol.asyncDispose]()` is automatically tracked—no `tsinverts` import required in your domain classes.
2. **External Teardown Hooks (`.onDispose`)**: For third-party libraries that don't implement `Symbol.dispose` (e.g. a database pool with `.end()`), attach a teardown callback at registration:
   ```ts
   builder
     .bind(PoolToken)
     .toAsyncFactory(async (cfg) => await createPool(cfg), [ConfigToken])
     .asSingleton()
     .onDispose((pool) => pool.end());
   ```
   When `.onDispose()` is specified, it acts as the disposal handler for that binding.
3. **Strict LIFO Order**: Dependents are always disposed *before* their dependencies.
4. **Cascading Child-Scope Disposal**: Disposing a parent `Scope` (or root `Container`) automatically disposes any still-open child scopes first (in LIFO order) before disposing its own tracked resources. Self-disposing a child detaches it from its parent.
5. **Sync vs. Async Safety**: Calling synchronous `dispose()` on a scope holding an async-only disposable throws `AsyncDisposalRequiredError` without silently leaking resources.
6. **Error Aggregation & Idempotency**: If multiple disposers throw, all remaining disposers still run and errors are surfaced as an `AggregateError`. Calling `dispose()` / `disposeAsync()` more than once is a safe no-op; resolving from a disposed scope throws `DisposedScopeError`.

## Async Resolution & Deduplication

- Synchronous `resolve()` throws `AsyncResolutionRequiredError` if the requested service or any non-lazy transitive dependency is async—use `resolveAsync()`.
- Concurrent `resolveAsync()` calls for the same `Singleton` or `Scoped` binding share a single in-flight promise (preventing double initialization). If initialization rejects, the failed promise is evicted so retries remain clean.
- Call `await container.initializeAsync()` at startup to eagerly warm up all non-external `Singleton` bindings and fail fast before serving traffic.
