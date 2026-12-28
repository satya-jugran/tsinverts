import type { AnyDependencyDescriptor, DependencyDescriptor, Token } from "../core/token.js";
import type { ServiceResolver } from "../core/types.js";
import type { ScopeFactory } from "../resolution/scope-factory.js";

/**
 * Discriminator identifying the concrete {@link ProviderStrategy} kind.
 */
export type ProviderKind =
  | "class"
  | "factory"
  | "async-factory"
  | "dynamic-factory"
  | "async-dynamic-factory"
  | "value"
  | "alias"
  | "external"
  | "decorator";

/**
 * Internal resolution operations supplied by a {@link Scope} to a {@link ProviderStrategy}.
 */
export interface ProviderResolutionContext {
  readonly resolver: ServiceResolver;
  resolveDescriptor<T>(descriptor: DependencyDescriptor<T>): T;
  resolveDescriptorAsync<T>(descriptor: DependencyDescriptor<T>): Promise<T>;
  resolveAlias<T>(target: Token<T>): T;
  resolveAliasAsync<T>(target: Token<T>): Promise<T>;
  resolveExternal<T>(token: Token<T>): T;
  /** Returns the container's intrinsic root {@link ScopeFactory}. */
  getScopeFactory(): ScopeFactory;
  /** Records the innermost provider's instance if the binding is container-owned (with its `disposeHook`). */
  trackInnerOwned(instance: unknown): void;
  /** Records a distinct decorator wrapper instance (`wrapper !== innerValue`) for LIFO disposal. */
  trackDecoratorWrapper(wrapper: unknown, innerValue: unknown): void;
}

/**
 * Abstract strategy responsible for instantiating or locating a service value.
 *
 * Uses polymorphic strategy dispatch instead of monolithic branching across
 * provider types.
 */
export abstract class ProviderStrategy<T> {
  /** Human-readable provider kind used in diagnostics and graph inspection. */
  abstract readonly kind: ProviderKind;

  /** `true` if this provider itself requires asynchronous creation. */
  abstract readonly isAsync: boolean;

  /**
   * Static dependency descriptors declared by this provider, used by
   * `DependencyGraphValidator` and `ContainerInspector`.
   */
  abstract readonly dependencies: readonly AnyDependencyDescriptor[];

  /**
   * Synchronously creates or retrieves the service instance.
   */
  abstract create(context: ProviderResolutionContext): T;

  /**
   * Asynchronously creates or retrieves the service instance.
   */
  abstract createAsync(context: ProviderResolutionContext): Promise<T>;
}
