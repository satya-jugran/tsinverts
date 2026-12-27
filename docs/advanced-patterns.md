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
- Resolving an unprovided external slot throws `ExternalBindingNotProvidedError` (while `Token.optional(ExternalToken)` cleanly resolves to `undefined`).
- Passing a non-external token to `s.provide(...)` throws `InvalidBindingError`.
- Root `Singleton` external slots can be provided via `builder.build({ configureRoot: (s) => s.provide(EnvToken, env) })`.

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
