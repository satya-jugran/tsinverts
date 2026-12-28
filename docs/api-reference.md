# API Reference

## Core Primitives

### `Token<T>`
- `Token.create<T>(name: string): Token<T>` — Creates a unique typed injection token.
- `Token.optional<T>(token: Token<T>): OptionalDependency<T>` — Resolves to `T | undefined`.
- `Token.many<T>(token: Token<T>): ManyDependency<T>` — Resolves to `readonly T[]`.
- `Token.lazy<T>(token: Token<T>): LazyDependency<T>` — Resolves to a scope-pinned `() => T` (sync targets only).
- `Token.lazyAsync<T>(token: Token<T>): LazyAsyncDependency<T>` — Resolves to a scope-pinned `() => Promise<T>`.

### `Lifetime`
- `Lifetime.Singleton` (`"singleton"`)
- `Lifetime.Scoped` (`"scoped"`)
- `Lifetime.Transient` (`"transient"`)

---

## Registration & Composition

### `ContainerBuilder`
- `has(token: Token<unknown>): boolean` — Returns `true` if `token` already has any binding registered.
- `bind<T>(token: Token<T>): BindingBuilder<T, this>` — Registers a single primary binding.
- `tryBind<T>(token: Token<T>): BindingBuilder<T, this>` — Registers a single primary binding only if `token` is not yet bound (fluent no-op otherwise).
- `bindMany<T>(token: Token<T>): BindingBuilder<T, this>` — Appends a multi-binding entry.
- `bindExternal<T>(token: Token<T>): ExternalBindingBuilder<T, this>` — Declares a per-scope runtime slot.
- `tryBindExternal<T>(token: Token<T>): ExternalBindingBuilder<T, this>` — Declares an external runtime slot only if `token` is not yet bound.
- `override<T>(token: Token<T>): BindingBuilder<T, this>` — Replaces existing binding(s) and clears decorators for `token`.
- `decorate<T, TCtor>(token, ctor, extraDeps?): this` — Wraps `token` with a compile-time verified OOP decorator class.
- `decorateFactory<T, TDeps>(token, factory, extraDeps?): this` — Wraps `token` with a tuple-inferred sync factory.
- `decorateAsyncFactory<T, TDeps>(token, factory, extraDeps?): this` — Wraps `token` with a tuple-inferred async factory.
- `registerModule(module: ServiceModule): this` — Applies a `ServiceModule`.
- `addInterceptor(interceptor: ResolutionInterceptor): this` — Registers a cross-cutting interceptor.
- `validate(): ValidationReport` — Runs static graph validation without throwing.
- `build(options?: ContainerBuildOptions): Container` — Compiles, validates (by default), and returns an immutable `Container`.

### `BindingBuilder<T, TParent>`
- `toClass(ctor, deps?)` — Binds to a concrete class constructor (abstract classes rejected at compile time).
- `toFactory(factory, deps?)` — Binds to a tuple-inferred synchronous factory.
- `toAsyncFactory(factory, deps?)` — Binds to a tuple-inferred asynchronous factory.
- `toDynamicFactory(factory)` — Escape hatch receiving `ServiceResolver` (sync).
- `toAsyncDynamicFactory(factory)` — Escape hatch receiving `ServiceResolver` (async).
- `toValue(value)` — Binds to a constant value (`Singleton`, `ownedByContainer(false)` by default).
- `toAlias<TTarget extends T>(target)` — Covariantly forwards resolution without duplicating instances; returns `AliasBindingBuilder` (`.done()` only).

### `AliasBindingBuilder<TParent>`
- `done(): TParent`

### `ConfiguredBindingBuilder<T, TParent>`
- `inLifetime(lifetime)` / `asSingleton()` / `asScoped()` / `asTransient()`
- `onDispose(hook: (instance: T) => void | Promise<void>)`
- `ownedByContainer(owned: boolean)`
- `done(): TParent`

### `ExternalBindingBuilder<T, TParent>`
- `asScoped()` / `asSingleton()`
- `onDispose(hook)` / `ownedByContainer(owned)`
- `done(): TParent`

### `ServiceModule`
- Abstract base class with `abstract configure(builder: ContainerBuilder): void`.

---

## Resolution & Lifecycle

### `Scope` (implements `ServiceResolver`, `Disposable`, `AsyncDisposable`)
- `resolve<T>(token: Token<T>): T`
- `resolveAsync<T>(token: Token<T>): Promise<T>`
- `resolveOptional<T>(token: Token<T>): T | undefined`
- `resolveOptionalAsync<T>(token: Token<T>): Promise<T | undefined>`
- `resolveMany<T>(token: Token<T>): readonly T[]`
- `resolveManyAsync<T>(token: Token<T>): Promise<readonly T[]>`
- `has(token: Token<unknown>): boolean`
- `createScope(configure?: (s: ScopeConfigurator) => void): Scope`
- `dispose(): void` / `[Symbol.dispose](): void`
- `disposeAsync(): Promise<void>` / `[Symbol.asyncDispose](): Promise<void>`
- `readonly isDisposed: boolean`

### `Container` (extends `Scope`)
- `initializeAsync(): Promise<void>` — Eagerly initializes all non-external `Singleton` bindings.
- `inspect(): ContainerGraphSnapshot` — Returns immutable graph metadata plus `toMermaid(): string`.

### `ScopeConfigurator`
- `hasExternal(token: Token<unknown>): boolean`
- `provide<T>(token: Token<T>, value: NoInfer<T>): this`
- `tryProvide<T>(token: Token<T>, value: NoInfer<T>): boolean`

### `ScopeFactory` & `ScopeFactoryToken`
- `ScopeFactory`: `{ createScope(configure?: ScopeConfigureCallback): Scope }`
- `ScopeFactoryToken`: Built-in `Singleton` `Token<ScopeFactory>` automatically resolvable from any `Container` or `Scope` (safe to inject into `Singleton` services; supports `decorate*()`, `toAlias()`, and `override(ScopeFactoryToken)`).

---

## Error Hierarchy (`DiError`)

Every error extends `DiError` and exposes a machine-readable `.code`:

| Error Class | Code | When Thrown |
| :--- | :--- | :--- |
| `BindingNotFoundError` | `BINDING_NOT_FOUND` | Resolving or validating an unbound required token |
| `DuplicateBindingError` | `DUPLICATE_BINDING` | Calling `bind()` or `bindExternal()` twice on the same token |
| `CircularDependencyError` | `CIRCULAR_DEPENDENCY` | Cycle detected without `Token.lazy(...)` (exposes `.cycle`) |
| `CaptiveDependencyError` | `CAPTIVE_DEPENDENCY` | `Singleton` depends on a `Scoped` service (exposes `.chain`) |
| `DisposedScopeError` | `DISPOSED_SCOPE` | Using a disposed `Scope`, `Container`, or scope-pinned `Lazy<T>` |
| `AsyncResolutionRequiredError` | `ASYNC_RESOLUTION_REQUIRED` | Calling sync `resolve()` on an async provider or dependency |
| `AsyncDisposalRequiredError` | `ASYNC_DISPOSAL_REQUIRED` | Calling sync `dispose()` with async-only disposables tracked |
| `ExternalBindingNotProvidedError` | `EXTERNAL_BINDING_NOT_PROVIDED` | Resolving an external slot not supplied via `createScope()` |
| `InvalidBindingError` | `INVALID_BINDING` | Incomplete binding, mixing `bind`/`bindMany`, or providing a non-external token |
| `ScopedResolutionError` | `SCOPED_RESOLUTION_ON_ROOT` | Resolving a `Scoped` binding directly from the root `Container` instead of a child `Scope` |
| `ContainerValidationError` | `CONTAINER_VALIDATION_FAILED` | Multiple graph validation issues detected during `build()` (exposes `.issues`) |
