import type { LifetimeValue } from "./lifetime.js";
import type { Token } from "./token.js";

/**
 * Base class for all errors thrown by `tsinverts`.
 */
export class DiError extends Error {
  /** Machine-readable error code identifying the failure category. */
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

/**
 * Thrown when attempting to resolve a required token that has no registered binding.
 */
export class BindingNotFoundError extends DiError {
  readonly token: Token<unknown>;
  readonly resolutionPath: readonly Token<unknown>[];

  constructor(token: Token<unknown>, resolutionPath: readonly Token<unknown>[] = []) {
    const trace =
      resolutionPath.length > 0
        ? ` Resolution path: ${[...resolutionPath, token].map((t) => t.name).join(" -> ")}.`
        : "";
    super("BINDING_NOT_FOUND", `No binding registered for ${token.toString()}.${trace}`);
    this.token = token;
    this.resolutionPath = Object.freeze([...resolutionPath]);
  }
}

/**
 * Thrown when a token is registered more than once with `bind()` instead of `bindMany()` or `override()`.
 */
export class DuplicateBindingError extends DiError {
  readonly token: Token<unknown>;

  constructor(token: Token<unknown>) {
    super(
      "DUPLICATE_BINDING",
      `Binding already registered for ${token.toString()}. Use bindMany() for multi-bindings or override() to replace an existing binding.`,
    );
    this.token = token;
  }
}

/**
 * Thrown when a circular dependency chain is detected without a breaking `Token.lazy(...)`.
 */
export class CircularDependencyError extends DiError {
  readonly cycle: readonly Token<unknown>[];

  constructor(cycle: readonly Token<unknown>[]) {
    const formatted = cycle.map((t) => t.name).join(" -> ");
    super(
      "CIRCULAR_DEPENDENCY",
      `Circular dependency detected: ${formatted}. Break the cycle using Token.lazy(...).`,
    );
    this.cycle = Object.freeze([...cycle]);
  }
}

/**
 * Thrown when a longer-lived service (e.g. `Singleton`) depends on a shorter-lived
 * service (e.g. `Scoped`), directly, transitively, or via `Token.lazy(...)`.
 */
export class CaptiveDependencyError extends DiError {
  readonly consumer: Token<unknown>;
  readonly consumerLifetime: LifetimeValue;
  readonly dependency: Token<unknown>;
  readonly dependencyLifetime: LifetimeValue;
  readonly chain: readonly Token<unknown>[];

  constructor(
    consumer: Token<unknown>,
    consumerLifetime: LifetimeValue,
    dependency: Token<unknown>,
    dependencyLifetime: LifetimeValue,
    chain: readonly Token<unknown>[],
  ) {
    const formatted = chain.map((t) => t.name).join(" -> ");
    super(
      "CAPTIVE_DEPENDENCY",
      `Captive dependency detected: ${consumer.toString()} (${consumerLifetime}) cannot depend on ${dependency.toString()} (${dependencyLifetime}). Path: ${formatted}.`,
    );
    this.consumer = consumer;
    this.consumerLifetime = consumerLifetime;
    this.dependency = dependency;
    this.dependencyLifetime = dependencyLifetime;
    this.chain = Object.freeze([...chain]);
  }
}

/**
 * Thrown when resolving from, creating a child scope from, or invoking a scope-pinned
 * lazy factory on a disposed {@link Scope} or {@link Container}.
 */
export class DisposedScopeError extends DiError {
  constructor(operation = "resolve from", options?: ErrorOptions) {
    super("DISPOSED_SCOPE", `Cannot ${operation} a disposed scope or container.`, options);
  }
}

/**
 * Thrown when `resolve()` or synchronous `Token.lazy(...)` targets a binding
 * that is (or transitively depends on) an async provider. Use `resolveAsync()`
 * or `Token.lazyAsync(...)` instead.
 */
export class AsyncResolutionRequiredError extends DiError {
  readonly token: Token<unknown>;

  constructor(token: Token<unknown>, customMessage?: string) {
    super(
      "ASYNC_RESOLUTION_REQUIRED",
      customMessage ??
        `Cannot synchronously resolve ${token.toString()} because it (or a dependency) is asynchronous. Use resolveAsync() instead.`,
    );
    this.token = token;
  }
}

/**
 * Thrown when synchronous `dispose()` encounters a tracked resource or child scope
 * that requires asynchronous disposal (`Symbol.asyncDispose` or async `onDispose`).
 */
export class AsyncDisposalRequiredError extends DiError {
  constructor(message = "Cannot synchronously dispose a scope containing asynchronous disposables. Use disposeAsync() or `await using` instead.") {
    super("ASYNC_DISPOSAL_REQUIRED", message);
  }
}

/**
 * Thrown when resolving a token declared with `bindExternal()` that was not provided
 * in the current or an ancestor scope via `createScope((s) => s.provide(...))`.
 */
export class ExternalBindingNotProvidedError extends DiError {
  readonly token: Token<unknown>;

  constructor(token: Token<unknown>) {
    super(
      "EXTERNAL_BINDING_NOT_PROVIDED",
      `External binding ${token.toString()} was not provided in the current scope. Supply it via createScope((s) => s.provide(token, value)).`,
    );
    this.token = token;
  }
}

/**
 * Thrown when `ScopeConfigurator.provide()` is called for a token that was not
 * declared via `bindExternal()`, or when a registration is structurally invalid.
 */
export class InvalidBindingError extends DiError {
  constructor(message: string) {
    super("INVALID_BINDING", message);
  }
}

/**
 * Thrown when attempting to resolve a `Scoped` binding directly from the root
 * {@link Container} instead of a child {@link Scope}.
 */
export class ScopedResolutionError extends DiError {
  readonly token: Token<unknown>;

  constructor(token: Token<unknown>) {
    super(
      "SCOPED_RESOLUTION_ON_ROOT",
      `Cannot resolve Scoped binding ${token.toString()} directly from the root Container. Create a child scope via container.createScope() instead, or pass { allowScopedOnRoot: true } to build().`,
    );
    this.token = token;
  }
}

/**
 * Aggregates one or more validation issues detected during `ContainerBuilder.build()`.
 */
export class ContainerValidationError extends DiError {
  readonly issues: readonly DiError[];

  constructor(issues: readonly DiError[]) {
    const summary = issues.map((issue, idx) => `  ${idx + 1}. [${issue.code}] ${issue.message}`).join("\n");
    super(
      "CONTAINER_VALIDATION_FAILED",
      `Container validation failed with ${issues.length} issue(s):\n${summary}`,
    );
    this.issues = Object.freeze([...issues]);
  }
}
