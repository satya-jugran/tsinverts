# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

[1.0.1]: https://github.com/satya-jugran/tsinverts/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/satya-jugran/tsinverts/releases/tag/v1.0.0
