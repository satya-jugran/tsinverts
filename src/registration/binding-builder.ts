import { Lifetime, type LifetimeValue } from "../core/lifetime.js";
import type { AnyDependencyDescriptor, DependencyDescriptor, Token } from "../core/token.js";
import type {
  ConcreteConstructor,
  DependencyTupleFor,
  DisposeHook,
  ResolveTuple,
  ServiceResolver,
} from "../core/types.js";
import { AliasProvider } from "../providers/alias-provider.js";
import { ClassProvider } from "../providers/class-provider.js";
import { ExternalProvider } from "../providers/external-provider.js";
import {
  AsyncDynamicFactoryProvider,
  AsyncFactoryProvider,
  DynamicFactoryProvider,
  FactoryProvider,
} from "../providers/factory-provider.js";
import type { ProviderStrategy } from "../providers/provider-strategy.js";
import { ValueProvider } from "../providers/value-provider.js";
import { BindingDefinition } from "./binding.js";

/**
 * Internal mutable draft backing a fluent {@link ConfiguredBindingBuilder} or
 * {@link ExternalBindingBuilder} before {@link ContainerBuilder.build} freezes it.
 */
export interface MutableBindingDraft<T = unknown> {
  readonly token: Token<T>;
  provider: ProviderStrategy<T> | undefined;
  lifetime: LifetimeValue;
  explicitLifetime: boolean;
  ownedByContainer: boolean;
  disposeHook: DisposeHook<unknown> | undefined;
  readonly isMulti: boolean;
  readonly isExternal: boolean;
}

/**
 * Compiles a finalized {@link MutableBindingDraft} into an immutable {@link BindingDefinition}.
 */
export function freezeBindingDraft<T>(draft: MutableBindingDraft<T>): BindingDefinition<T> {
  if (draft.provider === undefined) {
    throw new Error(`Incomplete binding for ${draft.token.toString()}: no provider configured.`);
  }
  return new BindingDefinition<T>({
    token: draft.token,
    provider: draft.provider,
    lifetime: draft.lifetime,
    explicitLifetime: draft.explicitLifetime,
    ownedByContainer: draft.ownedByContainer,
    disposeHook: draft.disposeHook,
    isMulti: draft.isMulti,
    isExternal: draft.isExternal,
    decoratorCount: 0,
  });
}

/**
 * Fluent builder returned after selecting a provider strategy, allowing
 * lifetime, disposal hook, and ownership configuration.
 */
export class ConfiguredBindingBuilder<T, TParent = unknown> {
  readonly #draft: MutableBindingDraft<T>;
  readonly #parent: TParent;

  constructor(draft: MutableBindingDraft<T>, parent: TParent) {
    this.#draft = draft;
    this.#parent = parent;
  }

  /**
   * Configures the service lifetime explicitly.
   */
  inLifetime(lifetime: LifetimeValue): this {
    this.#draft.lifetime = lifetime;
    this.#draft.explicitLifetime = true;
    return this;
  }

  /**
   * Configures a single shared instance owned by the root {@link Container}.
   */
  asSingleton(): this {
    return this.inLifetime(Lifetime.Singleton);
  }

  /**
   * Configures one instance per {@link Scope}.
   */
  asScoped(): this {
    return this.inLifetime(Lifetime.Scoped);
  }

  /**
   * Configures a fresh instance on every resolution (disposable instances are
   * tracked by the resolving {@link Scope} by default).
   */
  asTransient(): this {
    return this.inLifetime(Lifetime.Transient);
  }

  /**
   * Registers an explicit teardown callback executed when the owning container
   * or scope is disposed. Automatically opts the binding into container ownership.
   */
  onDispose(hook: DisposeHook<T>): this {
    this.#draft.disposeHook = hook as DisposeHook<unknown>;
    this.#draft.ownedByContainer = true;
    return this;
  }

  /**
   * Controls whether the container/scope tracks and disposes instances created
   * by this binding. Defaults to `true` for classes/factories (including
   * `Transient`) and `false` for pre-constructed values/aliases/externals.
   */
  ownedByContainer(owned: boolean): this {
    this.#draft.ownedByContainer = owned;
    return this;
  }

  /**
   * Returns control to the parent {@link ContainerBuilder} for fluent chaining.
   */
  done(): TParent {
    return this.#parent;
  }
}

/**
 * Fluent builder for declaring an external runtime slot via `ContainerBuilder.bindExternal()`.
 */
export class ExternalBindingBuilder<T, TParent = unknown> {
  readonly #draft: MutableBindingDraft<T>;
  readonly #parent: TParent;

  constructor(draft: MutableBindingDraft<T>, parent: TParent) {
    this.#draft = draft;
    this.#parent = parent;
  }

  /**
   * Marks this external slot as `Scoped` (default and recommended for per-request context).
   */
  asScoped(): this {
    this.#draft.lifetime = Lifetime.Scoped;
    this.#draft.explicitLifetime = true;
    return this;
  }

  /**
   * Marks this external slot as `Singleton` (must be provided on the root container or scope).
   */
  asSingleton(): this {
    this.#draft.lifetime = Lifetime.Singleton;
    this.#draft.explicitLifetime = true;
    return this;
  }

  /**
   * Registers an optional teardown hook for externally provided values.
   */
  onDispose(hook: DisposeHook<T>): this {
    this.#draft.disposeHook = hook as DisposeHook<unknown>;
    this.#draft.ownedByContainer = true;
    return this;
  }

  /**
   * Opts externally provided disposable values into or out of scope ownership.
   * Defaults to `false` since external values are typically owned by the caller.
   */
  ownedByContainer(owned: boolean): this {
    this.#draft.ownedByContainer = owned;
    return this;
  }

  /**
   * Returns control to the parent {@link ContainerBuilder} for fluent chaining.
   */
  done(): TParent {
    return this.#parent;
  }
}

/**
 * Narrow fluent builder returned by `BindingBuilder.toAlias()`.
 *
 * Aliases always inherit the lifetime and disposal ownership of their target
 * binding, so lifetime/disposal modifiers are intentionally disallowed at
 * compile time.
 */
export class AliasBindingBuilder<TParent = unknown> {
  readonly #parent: TParent;

  constructor(parent: TParent) {
    this.#parent = parent;
  }

  /**
   * Returns control to the parent {@link ContainerBuilder} for fluent chaining.
   */
  done(): TParent {
    return this.#parent;
  }
}

/**
 * Fluent provider-selection builder returned by `ContainerBuilder.bind()`,
 * `ContainerBuilder.bindMany()`, and `ContainerBuilder.override()`.
 */
export class BindingBuilder<T, TParent = unknown> {
  readonly #draft: MutableBindingDraft<T>;
  readonly #parent: TParent;

  constructor(draft: MutableBindingDraft<T>, parent: TParent) {
    this.#draft = draft;
    this.#parent = parent;
  }

  /**
   * Binds the token to a concrete class constructor whose parameters are
   * compile-time verified against `deps`.
   *
   * Abstract classes are rejected at compile time. For zero-argument constructors,
   * `deps` may be omitted.
   */
  toClass<TCtor extends ConcreteConstructor<T>>(
    ctor: TCtor,
    ...depsArg: [] extends ConstructorParameters<TCtor>
      ? [deps?: DependencyTupleFor<ConstructorParameters<TCtor>>]
      : [deps: DependencyTupleFor<ConstructorParameters<TCtor>>]
  ): ConfiguredBindingBuilder<T, TParent> {
    const deps = (depsArg[0] ?? []) as readonly AnyDependencyDescriptor[];
    this.#draft.provider = new ClassProvider<T>(ctor, deps);
    this.#draft.ownedByContainer = true;
    return new ConfiguredBindingBuilder<T, TParent>(this.#draft, this.#parent);
  }

  /**
   * Binds the token to a synchronous factory whose parameter types are inferred
   * directly from the `deps` descriptor tuple (zero drift).
   */
  toFactory<const TDeps extends readonly DependencyDescriptor<unknown>[] = readonly []>(
    factory: (...args: ResolveTuple<TDeps>) => T,
    ...depsArg: TDeps extends readonly [] ? [deps?: TDeps] : [deps: TDeps]
  ): ConfiguredBindingBuilder<T, TParent> {
    const deps = (depsArg[0] ?? []) as readonly AnyDependencyDescriptor[];
    this.#draft.provider = new FactoryProvider<T>(
      factory as (...args: unknown[]) => T,
      deps,
    );
    this.#draft.ownedByContainer = true;
    return new ConfiguredBindingBuilder<T, TParent>(this.#draft, this.#parent);
  }

  /**
   * Binds the token to an asynchronous factory whose parameter types are inferred
   * directly from the `deps` descriptor tuple (zero drift).
   */
  toAsyncFactory<const TDeps extends readonly DependencyDescriptor<unknown>[] = readonly []>(
    factory: (...args: ResolveTuple<TDeps>) => Promise<T>,
    ...depsArg: TDeps extends readonly [] ? [deps?: TDeps] : [deps: TDeps]
  ): ConfiguredBindingBuilder<T, TParent> {
    const deps = (depsArg[0] ?? []) as readonly AnyDependencyDescriptor[];
    this.#draft.provider = new AsyncFactoryProvider<T>(
      this.#draft.token,
      factory as (...args: unknown[]) => Promise<T>,
      deps,
    );
    this.#draft.ownedByContainer = true;
    return new ConfiguredBindingBuilder<T, TParent>(this.#draft, this.#parent);
  }

  /**
   * Escape hatch for dynamic synchronous resolution receiving a {@link ServiceResolver}.
   * Prefer {@link toFactory} when dependencies are known statically.
   */
  toDynamicFactory(
    factory: (resolver: ServiceResolver) => T,
  ): ConfiguredBindingBuilder<T, TParent> {
    this.#draft.provider = new DynamicFactoryProvider<T>(factory);
    this.#draft.ownedByContainer = true;
    return new ConfiguredBindingBuilder<T, TParent>(this.#draft, this.#parent);
  }

  /**
   * Escape hatch for dynamic asynchronous resolution receiving a {@link ServiceResolver}.
   * Prefer {@link toAsyncFactory} when dependencies are known statically.
   */
  toAsyncDynamicFactory(
    factory: (resolver: ServiceResolver) => Promise<T>,
  ): ConfiguredBindingBuilder<T, TParent> {
    this.#draft.provider = new AsyncDynamicFactoryProvider<T>(this.#draft.token, factory);
    this.#draft.ownedByContainer = true;
    return new ConfiguredBindingBuilder<T, TParent>(this.#draft, this.#parent);
  }

  /**
   * Binds the token to a pre-constructed constant value.
   * Defaults to `Singleton` lifetime and `ownedByContainer(false)`.
   */
  toValue(value: T): ConfiguredBindingBuilder<T, TParent> {
    this.#draft.provider = new ValueProvider<T>(value);
    this.#draft.lifetime = Lifetime.Singleton;
    this.#draft.explicitLifetime = true;
    this.#draft.ownedByContainer = false;
    return new ConfiguredBindingBuilder<T, TParent>(this.#draft, this.#parent);
  }

  /**
   * Covariantly forwards this token to another binding (`TTarget extends T`)
   * without duplicating instances.
   *
   * Ideal for exposing a single concrete class instance through its base class,
   * abstract class, and implemented interface tokens simultaneously.
   * Returns {@link AliasBindingBuilder} so invalid lifetime or disposal
   * modifiers on aliases are rejected at compile time.
   */
  toAlias<TTarget extends T>(target: Token<TTarget>): AliasBindingBuilder<TParent> {
    this.#draft.provider = new AliasProvider<T>(target as Token<T>);
    this.#draft.ownedByContainer = false;
    return new AliasBindingBuilder<TParent>(this.#parent);
  }
}

/**
 * Helper creating the default {@link MutableBindingDraft} for an external binding.
 */
export function createExternalDraft<T>(token: Token<T>): MutableBindingDraft<T> {
  return {
    token,
    provider: new ExternalProvider<T>(token),
    lifetime: Lifetime.Scoped,
    explicitLifetime: false,
    ownedByContainer: false,
    disposeHook: undefined,
    isMulti: false,
    isExternal: true,
  };
}
