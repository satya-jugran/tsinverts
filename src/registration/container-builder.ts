import {
  BindingNotFoundError,
  ContainerValidationError,
  DuplicateBindingError,
  InvalidBindingError,
} from "../core/errors.js";
import { Lifetime, type LifetimeValue } from "../core/lifetime.js";
import type { AnyDependencyDescriptor, DependencyDescriptor, Token } from "../core/token.js";
import type {
  BuildOptions,
  DecoratorConstructor,
  DependencyTupleFor,
  ResolveTuple,
  TailTuple,
} from "../core/types.js";
import {
  DependencyGraphValidator,
  type ValidationReport,
} from "../diagnostics/graph-validator.js";
import { AliasProvider } from "../providers/alias-provider.js";
import { DecoratorProvider } from "../providers/decorator-provider.js";
import type { ProviderStrategy } from "../providers/provider-strategy.js";
import { Container } from "../resolution/container.js";
import type { ResolutionInterceptor } from "../resolution/interceptor.js";
import { ScopeConfigurator } from "../resolution/scope-configurator.js";
import {
  IntrinsicScopeFactoryProvider,
  ScopeFactoryToken,
} from "../resolution/scope-factory.js";
import type { ScopeConfigureCallback } from "../resolution/scope.js";
import { BindingDefinition } from "./binding.js";
import {
  BindingBuilder,
  createExternalDraft,
  ExternalBindingBuilder,
  freezeBindingDraft,
  type MutableBindingDraft,
} from "./binding-builder.js";
import { BindingRegistry } from "./binding-registry.js";
import type { ServiceModule } from "./service-module.js";

interface PendingDecorator {
  readonly token: Token<unknown>;
  readonly extraDependencies: readonly AnyDependencyDescriptor[];
  readonly isAsync: boolean;
  readonly wrap: (innerValue: unknown, args: unknown[]) => unknown | Promise<unknown>;
}

/**
 * Extended build options including optional root external value configuration.
 */
export interface ContainerBuildOptions extends BuildOptions {
  /**
   * Optional callback for supplying root-level `Singleton` external values
   * declared via `bindExternal(...).asSingleton()`.
   */
  readonly configureRoot?: ScopeConfigureCallback | undefined;
}

/**
 * Mutable composition-root builder that configures tokens, modules, decorators,
 * external scope slots, and interceptors, then compiles and validates an
 * immutable {@link Container}.
 */
export class ContainerBuilder {
  readonly #draftsByToken: Map<symbol, MutableBindingDraft<unknown>[]> = new Map();
  readonly #decoratorsByToken: Map<symbol, PendingDecorator[]> = new Map();
  readonly #interceptors: ResolutionInterceptor[] = [];
  readonly #validator: DependencyGraphValidator = new DependencyGraphValidator();

  /**
   * Returns `true` if at least one binding (single, multi, or external) has already
   * been registered for `token` on this builder.
   */
  has(token: Token<unknown>): boolean {
    const existing = this.#draftsByToken.get(token.id);
    return existing !== undefined && existing.length > 0;
  }

  /**
   * Registers a single primary binding for `token` if and only if `token` is not
   * already registered. When `token` already has a binding, returns a fluent no-op
   * builder that preserves the existing binding without throwing.
   */
  tryBind<T>(token: Token<T>): BindingBuilder<T, this> {
    if (this.has(token)) {
      const detachedDraft: MutableBindingDraft<T> = {
        token,
        provider: undefined,
        lifetime: Lifetime.Transient,
        explicitLifetime: false,
        ownedByContainer: true,
        disposeHook: undefined,
        isMulti: false,
        isExternal: false,
      };
      return new BindingBuilder<T, this>(detachedDraft, this);
    }
    return this.bind(token);
  }

  /**
   * Declares an external runtime slot for `token` if and only if `token` is not
   * already registered. When `token` already has a binding, returns a fluent no-op
   * builder that preserves the existing binding without throwing.
   */
  tryBindExternal<T>(token: Token<T>): ExternalBindingBuilder<T, this> {
    if (this.has(token)) {
      return new ExternalBindingBuilder<T, this>(createExternalDraft(token), this);
    }
    return this.bindExternal(token);
  }

  /**
   * Registers a single primary binding for `token`.
   *
   * @throws `DuplicateBindingError` if `token` is already registered.
   * @throws `InvalidBindingError` if `token` was previously registered with `bindMany()`.
   */
  bind<T>(token: Token<T>): BindingBuilder<T, this> {
    const existing = this.#draftsByToken.get(token.id);
    if (existing !== undefined && existing.length > 0) {
      const first = existing[0];
      if (first !== undefined && first.isMulti) {
        throw new InvalidBindingError(
          `Cannot use bind() for ${token.toString()} because it was already registered with bindMany().`,
        );
      }
      throw new DuplicateBindingError(token);
    }

    const draft: MutableBindingDraft<T> = {
      token,
      provider: undefined,
      lifetime: Lifetime.Transient,
      explicitLifetime: false,
      ownedByContainer: true,
      disposeHook: undefined,
      isMulti: false,
      isExternal: false,
    };

    this.#draftsByToken.set(token.id, [draft as MutableBindingDraft<unknown>]);
    return new BindingBuilder<T, this>(draft, this);
  }

  /**
   * Appends a multi-binding entry for `token`, resolvable via `Token.many(token)`
   * or `scope.resolveMany(token)`.
   *
   * @throws `InvalidBindingError` if `token` was previously registered as a single or external binding.
   */
  bindMany<T>(token: Token<T>): BindingBuilder<T, this> {
    const existing = this.#draftsByToken.get(token.id);
    if (existing !== undefined && existing.length > 0) {
      const first = existing[0];
      if (first !== undefined && !first.isMulti) {
        throw new InvalidBindingError(
          `Cannot use bindMany() for ${token.toString()} because it was already registered with bind() or bindExternal().`,
        );
      }
    }

    const draft: MutableBindingDraft<T> = {
      token,
      provider: undefined,
      lifetime: Lifetime.Transient,
      explicitLifetime: false,
      ownedByContainer: true,
      disposeHook: undefined,
      isMulti: true,
      isExternal: false,
    };

    if (existing !== undefined) {
      existing.push(draft as MutableBindingDraft<unknown>);
    } else {
      this.#draftsByToken.set(token.id, [draft as MutableBindingDraft<unknown>]);
    }

    return new BindingBuilder<T, this>(draft, this);
  }

  /**
   * Declares an external runtime slot whose value is provided when creating a
   * {@link Scope} via `container.createScope((s) => s.provide(token, value))`.
   *
   * External slots participate fully in startup graph validation, including
   * captive-dependency checks.
   *
   * @throws `DuplicateBindingError` if `token` is already registered.
   */
  bindExternal<T>(token: Token<T>): ExternalBindingBuilder<T, this> {
    const existing = this.#draftsByToken.get(token.id);
    if (existing !== undefined && existing.length > 0) {
      throw new DuplicateBindingError(token);
    }

    const draft = createExternalDraft(token);
    this.#draftsByToken.set(token.id, [draft as MutableBindingDraft<unknown>]);
    return new ExternalBindingBuilder<T, this>(draft, this);
  }

  /**
   * Replaces any existing single, multi, or external binding (and clears prior
   * decorators) for `token`. Primarily designed for clean adapter swapping in tests.
   */
  override<T>(token: Token<T>): BindingBuilder<T, this> {
    this.#decoratorsByToken.delete(token.id);

    const draft: MutableBindingDraft<T> = {
      token,
      provider: undefined,
      lifetime: Lifetime.Transient,
      explicitLifetime: false,
      ownedByContainer: true,
      disposeHook: undefined,
      isMulti: false,
      isExternal: false,
    };

    this.#draftsByToken.set(token.id, [draft as MutableBindingDraft<unknown>]);
    return new BindingBuilder<T, this>(draft, this);
  }

  /**
   * Wraps the service registered for `token` with an OOP decorator class.
   *
   * Compile-time verified: `ctor`'s first parameter must accept `T`, its return
   * type must be assignable to `T`, and all remaining constructor parameters
   * must match `extraDeps`.
   */
  decorate<T, TCtor extends DecoratorConstructor<T>>(
    token: Token<T>,
    ctor: TCtor,
    ...extraDepsArg: [] extends TailTuple<ConstructorParameters<TCtor>>
      ? [extraDeps?: DependencyTupleFor<TailTuple<ConstructorParameters<TCtor>>>]
      : [extraDeps: DependencyTupleFor<TailTuple<ConstructorParameters<TCtor>>>]
  ): this {
    const extraDeps = (extraDepsArg[0] ?? []) as readonly AnyDependencyDescriptor[];
    this.#pushDecorator({
      token: token as Token<unknown>,
      extraDependencies: extraDeps,
      isAsync: false,
      wrap: (innerValue: unknown, args: unknown[]): unknown =>
        new ctor(innerValue as T, ...args),
    });
    return this;
  }

  /**
   * Wraps the service registered for `token` with a synchronous factory decorator
   * whose trailing parameters are inferred directly from `extraDeps`.
   */
  decorateFactory<
    T,
    const TDeps extends readonly DependencyDescriptor<unknown>[] = readonly [],
  >(
    token: Token<T>,
    factory: (inner: T, ...args: ResolveTuple<TDeps>) => T,
    ...extraDepsArg: TDeps extends readonly [] ? [extraDeps?: TDeps] : [extraDeps: TDeps]
  ): this {
    const extraDeps = (extraDepsArg[0] ?? []) as readonly AnyDependencyDescriptor[];
    this.#pushDecorator({
      token: token as Token<unknown>,
      extraDependencies: extraDeps,
      isAsync: false,
      wrap: (innerValue: unknown, args: unknown[]): unknown =>
        (factory as (inner: T, ...a: unknown[]) => T)(innerValue as T, ...args),
    });
    return this;
  }

  /**
   * Wraps the service registered for `token` with an asynchronous factory decorator
   * whose trailing parameters are inferred directly from `extraDeps`.
   */
  decorateAsyncFactory<
    T,
    const TDeps extends readonly DependencyDescriptor<unknown>[] = readonly [],
  >(
    token: Token<T>,
    factory: (inner: T, ...args: ResolveTuple<TDeps>) => Promise<T>,
    ...extraDepsArg: TDeps extends readonly [] ? [extraDeps?: TDeps] : [extraDeps: TDeps]
  ): this {
    const extraDeps = (extraDepsArg[0] ?? []) as readonly AnyDependencyDescriptor[];
    this.#pushDecorator({
      token: token as Token<unknown>,
      extraDependencies: extraDeps,
      isAsync: true,
      wrap: (innerValue: unknown, args: unknown[]): Promise<unknown> =>
        (factory as (inner: T, ...a: unknown[]) => Promise<T>)(innerValue as T, ...args),
    });
    return this;
  }

  /**
   * Applies a {@link ServiceModule}'s registrations onto this builder.
   */
  registerModule(module: ServiceModule): this {
    module.configure(this);
    return this;
  }

  /**
   * Registers a cross-cutting {@link ResolutionInterceptor} invoked around every resolution.
   */
  addInterceptor(interceptor: ResolutionInterceptor): this {
    this.#interceptors.push(interceptor);
    return this;
  }

  /**
   * Compiles the current registrations and runs static graph validation without
   * throwing on graph issues, returning a detailed {@link ValidationReport}.
   */
  validate(): ValidationReport {
    const compiled = this.#compileBindings();
    return this.#validator.validate(compiled);
  }

  /**
   * Compiles all bindings, validates the dependency graph (unless `validateOnBuild: false`),
   * and returns an immutable {@link Container}.
   *
   * @throws `InvalidBindingError` if any binding was left incomplete (no provider selected).
   * @throws `BindingNotFoundError` / `CircularDependencyError` / `CaptiveDependencyError` /
   *         `ContainerValidationError` when startup validation fails.
   */
  build(options?: ContainerBuildOptions): Container {
    const compiled = this.#compileBindings();
    const report = this.#validator.validate(compiled);

    const shouldValidate = options?.validateOnBuild ?? true;
    if (shouldValidate && !report.valid) {
      if (report.issues.length === 1) {
        const single = report.issues[0];
        if (single !== undefined) {
          throw single;
        }
      }
      throw new ContainerValidationError(report.issues);
    }

    const registry = new BindingRegistry(compiled, report.asyncTokenIds);
    const rootConfigurator = new ScopeConfigurator(registry);
    if (options?.configureRoot !== undefined) {
      options.configureRoot(rootConfigurator);
    }

    return new Container(
      registry,
      Object.freeze([...this.#interceptors]),
      rootConfigurator.buildValues(),
      options?.allowScopedOnRoot ?? false,
    );
  }

  #pushDecorator(decorator: PendingDecorator): void {
    const list = this.#decoratorsByToken.get(decorator.token.id);
    if (list !== undefined) {
      list.push(decorator);
    } else {
      this.#decoratorsByToken.set(decorator.token.id, [decorator]);
    }
  }

  #compileBindings(): Map<symbol, BindingDefinition<unknown>[]> {
    const rawMap = new Map<symbol, BindingDefinition<unknown>[]>();

    for (const [tokenId, drafts] of this.#draftsByToken.entries()) {
      const frozen: BindingDefinition<unknown>[] = [];
      for (const draft of drafts) {
        if (draft.provider === undefined) {
          throw new InvalidBindingError(
            `Incomplete binding for ${draft.token.toString()}: select a provider via toClass(), toFactory(), toValue(), or toAlias().`,
          );
        }
        frozen.push(freezeBindingDraft(draft));
      }
      rawMap.set(tokenId, frozen);
    }

    // Resolve effective lifetimes for aliases that did not explicitly specify a lifetime
    const resolvedMap = new Map<symbol, BindingDefinition<unknown>[]>();
    for (const [tokenId, list] of rawMap.entries()) {
      const updated = list.map((binding) => {
        if (binding.provider instanceof AliasProvider && !binding.explicitLifetime) {
          const inherited = this.#resolveAliasLifetime(binding.provider.target, rawMap, new Set([tokenId]));
          if (inherited !== undefined) {
            return binding.withLifetime(inherited);
          }
        }
        return binding;
      });
      resolvedMap.set(tokenId, updated);
    }

    // Apply stacked decorators per token (order-independent with respect to bind())
    for (const [tokenId, decorators] of this.#decoratorsByToken.entries()) {
      let targetList = resolvedMap.get(tokenId);
      const firstDecorator = decorators[0];
      if (targetList === undefined || targetList.length === 0) {
        if (tokenId === ScopeFactoryToken.id) {
          targetList = [
            new BindingDefinition<unknown>({
              token: ScopeFactoryToken,
              provider: new IntrinsicScopeFactoryProvider(),
              lifetime: Lifetime.Singleton,
              explicitLifetime: true,
              ownedByContainer: false,
              disposeHook: undefined,
              isMulti: false,
              isExternal: false,
              decoratorCount: 0,
            }),
          ];
        } else {
          if (firstDecorator !== undefined) {
            throw new BindingNotFoundError(firstDecorator.token);
          }
          continue;
        }
      }

      const wrappedList = targetList.map((binding) => {
        let currentProvider: ProviderStrategy<unknown> = binding.provider;
        for (const decorator of decorators) {
          currentProvider = new DecoratorProvider<unknown>(
            binding.token,
            currentProvider,
            decorator.extraDependencies,
            decorator.wrap,
            decorator.isAsync,
          );
        }
        return binding.withProvider(currentProvider, decorators.length);
      });

      resolvedMap.set(tokenId, wrappedList);
    }

    return resolvedMap;
  }

  #resolveAliasLifetime(
    target: Token<unknown>,
    rawMap: ReadonlyMap<symbol, readonly BindingDefinition<unknown>[]>,
    visited: Set<symbol>,
  ): LifetimeValue | undefined {
    if (visited.has(target.id)) {
      return undefined;
    }
    visited.add(target.id);

    const list = rawMap.get(target.id);
    if (list === undefined || list.length === 0) {
      return target.id === ScopeFactoryToken.id ? Lifetime.Singleton : undefined;
    }
    const primary = list[list.length - 1];
    if (primary === undefined) {
      return undefined;
    }
    if (primary.provider instanceof AliasProvider && !primary.explicitLifetime) {
      return this.#resolveAliasLifetime(primary.provider.target, rawMap, visited);
    }
    return primary.lifetime;
  }
}
