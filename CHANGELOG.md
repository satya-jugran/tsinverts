# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-28

### Added
- Built-in `ScopeFactory` interface and `ScopeFactoryToken` automatically resolvable from any `Container` or `Scope` (supporting `decorate*()`, `toAlias()`, and `override(ScopeFactoryToken)`) for injecting root scope creation into `Singleton` services.
- `ContainerBuilder.has(token)`, `ContainerBuilder.tryBind(token)`, and `ContainerBuilder.tryBindExternal(token)` for idempotent `ServiceModule` defaults (order-independent across `tryBind` modules, and preserves pre-registered `bind()` calls; calling `bind()` after `tryBind()` still throws `DuplicateBindingError`).
- `ScopeConfigurator.hasExternal(token)` and `ScopeConfigurator.tryProvide(token, value)` for safely supplying optional external slots without throwing `InvalidBindingError`.
- `ScopedResolutionError` (`SCOPED_RESOLUTION_ON_ROOT`) and `BuildOptions.allowScopedOnRoot` (default `false`) to guard against accidentally resolving `Scoped` bindings directly on the root `Container`.
- `disposeResourcesLifoSync()` helper exported alongside `disposeResourcesLifoAsync()`.

### Fixed
- Retained `ServiceResolver` instances captured from `toDynamicFactory()` / `toAsyncDynamicFactory()` no longer keep the creation-time call stack pinned and trigger false-positive `CircularDependencyError` on subsequent calls, while preserving runtime `Singleton -> Scoped` `CaptiveDependencyError` checks across any `Transient` intermediates.
- Synchronous creation failures inside decorated bindings now deterministically unwind intermediate tracked resources in LIFO order—including initiating `AsyncDisposable`-only cleanup immediately and awaiting its completion in `Scope.disposeAsync()`. Direct `disposeResourcesLifoSync()` calls also initiate `AsyncDisposable`-only teardown and raise `AsyncDisposalRequiredError`.
- Decorated `bindExternal().asScoped()` bindings now strictly cache and dispose their decorated wrapper per resolving `Scope` (while still inheriting raw external values from ancestor scopes and disposing raw owned values once on the providing scope). This prevents cross-scope leaks through `Scoped` or dynamic-factory decorator dependencies and prevents caching `Scoped` wrappers on the root `Container` when `configureRoot` provides a fallback.
- Guarded `isSyncDisposable()` and `isAsyncDisposable()` against runtimes without `Symbol.dispose` / `Symbol.asyncDispose`.

### Changed
- Included `src/` in published package `"files"` so `.d.ts.map` Go-to-Definition and `.js.map` stack traces resolve cleanly in consumer IDEs.
- Updated minimum supported Node.js engine to `>=24.0.0`.

## [1.0.1] - 2026-12-28

### Changed
- Updated `repository`, `homepage`, and `bugs` URLs in `package.json` to point to `https://github.com/satya-jugran/tsinverts`.
- Added `CHANGELOG.md` and included it in the published package files.

## [1.0.0] - 2026-12-28

### Added
- Initial release of `tsinverts`, a zero-metadata, pure-OOP, compile-time type-safe Dependency Injection framework built natively for TypeScript 7.
- Strongly typed `Token<T>` value objects and dependency descriptors (`Token.optional`, `Token.many`, `Token.lazy`, `Token.lazyAsync`).
- Class, tuple factory, async factory, dynamic factory, value, external, and covariant alias providers, plus multi-bindings (`bindMany`) and stackable per-token `decorate`.
- Explicit `Singleton`, `Scoped`, and `Transient` lifetimes with startup and runtime captive-dependency prevention.
- Deterministic LIFO disposal via ES `Symbol.dispose` / `Symbol.asyncDispose` (`using` / `await using`), cascading child-scope disposal, and `.onDispose(...)` hooks.
- Modular composition (`ServiceModule`), per-scope external context (`bindExternal`), `ResolutionInterceptor`, static graph validation, and Mermaid graph inspection.

[1.1.0]: https://github.com/satya-jugran/tsinverts/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/satya-jugran/tsinverts/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/satya-jugran/tsinverts/releases/tag/v1.0.0
