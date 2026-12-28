import type { DependencyDescriptor, Token } from "./token.js";
import type { LifetimeValue } from "./lifetime.js";

/**
 * Concrete constructable class signature returning `T`.
 * Abstract classes are intentionally rejected by this type.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Required for contravariant constructor parameter inference across arbitrary concrete classes
export type ConcreteConstructor<T = unknown, TArgs extends readonly any[] = any[]> = new (
  ...args: TArgs
) => T;

/**
 * Extracts the resolved value type produced by a {@link DependencyDescriptor}.
 */
export type UnwrapDependency<TDescriptor> =
  TDescriptor extends DependencyDescriptor<infer TValue> ? TValue : never;

/**
 * Maps a tuple of {@link DependencyDescriptor}s to the tuple of resolved argument types.
 */
export type ResolveTuple<TDeps extends readonly DependencyDescriptor<unknown>[]> = {
  -readonly [K in keyof TDeps]: UnwrapDependency<TDeps[K]>;
};

/**
 * Maps a constructor parameter tuple to a matching tuple of typed
 * {@link DependencyDescriptor}s, preserving parameter labels and optionality.
 */
export type DependencyTupleFor<TParams extends readonly unknown[]> = {
  [K in keyof TParams]: DependencyDescriptor<TParams[K]>;
};

/**
 * Extracts all parameters after the first element of a tuple.
 */
export type TailTuple<TTuple extends readonly unknown[]> = TTuple extends readonly [
  unknown,
  ...infer TRest,
]
  ? TRest
  : readonly [];

/**
 * Concrete decorator constructor whose first parameter accepts `T` and whose
 * return type is assignable to `T`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Required for inferring trailing decorator dependencies
export type DecoratorConstructor<T, TRest extends readonly any[] = any[]> = new (
  inner: T,
  ...rest: TRest
) => T;

/**
 * Optional teardown callback executed when the owning container or scope is disposed.
 */
export type DisposeHook<T> = (instance: T) => void | Promise<void>;

/**
 * Read-only resolution contract implemented by {@link Scope} and {@link Container}.
 */
export interface ServiceResolver {
  /**
   * Synchronously resolves the service registered for `token`.
   *
   * @throws `BindingNotFoundError` if no binding exists for `token`.
   * @throws `AsyncResolutionRequiredError` if the binding or a transitive dependency is async.
   * @throws `DisposedScopeError` if this scope or container has been disposed.
   * @throws `ExternalBindingNotProvidedError` if `token` is an external slot not provided in scope.
   */
  resolve<T>(token: Token<T>): T;

  /**
   * Asynchronously resolves the service registered for `token`.
   * Supports both synchronous and asynchronous providers seamlessly.
   */
  resolveAsync<T>(token: Token<T>): Promise<T>;

  /**
   * Synchronously resolves `token`, returning `undefined` if no binding is registered.
   */
  resolveOptional<T>(token: Token<T>): T | undefined;

  /**
   * Asynchronously resolves `token`, returning `undefined` if no binding is registered.
   */
  resolveOptionalAsync<T>(token: Token<T>): Promise<T | undefined>;

  /**
   * Synchronously resolves all multi-bindings (or single binding) registered for `token`.
   * Returns an empty array if nothing is registered.
   */
  resolveMany<T>(token: Token<T>): readonly T[];

  /**
   * Asynchronously resolves all multi-bindings (or single binding) registered for `token`.
   * Returns an empty array if nothing is registered.
   */
  resolveManyAsync<T>(token: Token<T>): Promise<readonly T[]>;

  /**
   * Returns `true` if at least one binding (or provided external value) exists for `token`.
   */
  has(token: Token<unknown>): boolean;
}

/**
 * Options controlling {@link ContainerBuilder.build} behavior.
 */
export interface BuildOptions {
  /**
   * When `true` (default), eagerly validates the entire dependency graph during
   * `build()` and throws on missing bindings, cycles, or captive dependencies.
   */
  readonly validateOnBuild?: boolean | undefined;
  /**
   * When `false` (default), resolving a `Scoped` binding directly from the root
   * {@link Container} throws {@link ScopedResolutionError} to prevent accidentally
   * caching request-scoped services as global singletons.
   */
  readonly allowScopedOnRoot?: boolean | undefined;
}

/**
 * Diagnostic metadata for a single node in a {@link ContainerGraphSnapshot}.
 */
export interface GraphNodeSnapshot {
  readonly tokenName: string;
  readonly lifetime: LifetimeValue;
  readonly providerKind: string;
  readonly isAsync: boolean;
  readonly isMulti: boolean;
  readonly isExternal: boolean;
  readonly decoratorCount: number;
  readonly dependencies: readonly GraphEdgeSnapshot[];
}

/**
 * Diagnostic metadata for a dependency edge in a {@link ContainerGraphSnapshot}.
 */
export interface GraphEdgeSnapshot {
  readonly targetTokenName: string;
  readonly kind: "required" | "optional" | "many" | "lazy" | "lazy-async";
}

/**
 * Serializable snapshot of a compiled container's dependency graph.
 */
export interface ContainerGraphSnapshot {
  readonly nodes: readonly GraphNodeSnapshot[];
  /**
   * Renders this dependency graph as a Mermaid `flowchart LR` diagram.
   */
  toMermaid(): string;
}
