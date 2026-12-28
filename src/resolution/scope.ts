import {
  AsyncDisposalRequiredError,
  AsyncResolutionRequiredError,
  BindingNotFoundError,
  DisposedScopeError,
  ExternalBindingNotProvidedError,
  ScopedResolutionError,
} from "../core/errors.js";
import { Lifetime } from "../core/lifetime.js";
import type { DependencyDescriptor, Token } from "../core/token.js";
import type { DisposeHook, ServiceResolver } from "../core/types.js";
import {
  DisposalTracker,
  disposeResourcesLifoAsync,
  unwindResourcesLifoSync,
  type TrackedResource,
} from "../lifecycle/disposal-tracker.js";
import {
  LIFETIME_MANAGERS,
  type AsyncCreationResult,
  type CacheLookupResult,
  type LifetimeStorageContext,
} from "../lifecycle/lifetime-manager.js";
import type { ProviderResolutionContext } from "../providers/provider-strategy.js";
import type { BindingDefinition } from "../registration/binding.js";
import type { BindingRegistry } from "../registration/binding-registry.js";
import {
  runAsyncInterceptors,
  runSyncInterceptors,
  type ResolutionInterceptor,
  type ResolutionInvocation,
} from "./interceptor.js";
import { ResolutionContext } from "./resolution-context.js";
import { ScopeConfigurator } from "./scope-configurator.js";
import { ScopeFactoryToken, type ScopeFactory } from "./scope-factory.js";

/**
 * Callback signature for configuring external runtime values when creating a {@link Scope}.
 */
export type ScopeConfigureCallback = (configurator: ScopeConfigurator) => void;

/**
 * Explicit lifetime & disposal boundary implementing {@link ServiceResolver},
 * `Disposable`, and `AsyncDisposable`.
 *
 * Supports native `using` / `await using` syntax, nested child scopes with
 * cascading LIFO disposal, per-scope external context values, and scope-pinned
 * `Token.lazy(...)` / `Token.lazyAsync(...)` resolution.
 */
export class Scope implements ServiceResolver, Disposable, AsyncDisposable {
  protected readonly registry: BindingRegistry;
  protected readonly interceptors: readonly ResolutionInterceptor[];
  readonly #parent: Scope | undefined;
  readonly #root: Scope;
  readonly #children: Set<Scope> = new Set();
  readonly #instances: Map<symbol, unknown> = new Map();
  readonly #pending: Map<symbol, Promise<unknown>> = new Map();
  readonly #externalValues: Map<symbol, unknown>;
  readonly #disposalTracker: DisposalTracker = new DisposalTracker();
  readonly #pendingUnwindDisposals: Set<Promise<void>> = new Set();
  readonly #storageContext: LifetimeStorageContext;
  readonly #allowScopedOnRoot: boolean;
  #intrinsicScopeFactory: ScopeFactory | undefined = undefined;
  #disposed: boolean = false;

  constructor(
    registry: BindingRegistry,
    interceptors: readonly ResolutionInterceptor[],
    parent: Scope | undefined,
    externalValues: ReadonlyMap<symbol, unknown>,
    allowScopedOnRoot: boolean = false,
  ) {
    this.registry = registry;
    this.interceptors = interceptors;
    this.#parent = parent;
    this.#root = parent === undefined ? this : parent.#root;
    this.#externalValues = new Map(externalValues);
    this.#allowScopedOnRoot = allowScopedOnRoot;

    const self = this;
    this.#storageContext = {
      get root(): LifetimeStorageContext {
        return self.#root.#storageContext;
      },
      get isDisposed(): boolean {
        return self.#disposed;
      },
      getCached(bindingId: symbol): CacheLookupResult {
        if (self.#instances.has(bindingId)) {
          return { found: true, value: self.#instances.get(bindingId) };
        }
        return { found: false };
      },
      setCached(bindingId: symbol, value: unknown): void {
        self.#instances.set(bindingId, value);
      },
      getPending(bindingId: symbol): Promise<unknown> | undefined {
        return self.#pending.get(bindingId);
      },
      setPending(bindingId: symbol, promise: Promise<unknown>): void {
        self.#pending.set(bindingId, promise);
      },
      deletePending(bindingId: symbol): void {
        self.#pending.delete(bindingId);
      },
      trackResource(instance: unknown, hook?: DisposeHook<unknown> | undefined): void {
        self.#disposalTracker.track(instance, hook);
      },
    };

    // Track owned external values immediately on the scope that received them
    for (const [tokenId, value] of this.#externalValues.entries()) {
      const binding = this.#findBindingByTokenId(tokenId);
      if (binding !== undefined && binding.ownedByContainer) {
        this.#disposalTracker.track(value, binding.disposeHook);
      }
    }
  }

  /**
   * Root container scope owning all `Singleton` instances.
   */
  get root(): Scope {
    return this.#root;
  }

  /**
   * Returns `true` once this scope has been disposed.
   */
  get isDisposed(): boolean {
    return this.#disposed;
  }

  /**
   * Creates a child scope that inherits singletons and ancestor external values
   * while isolating `Scoped` instances and resource disposal.
   *
   * Disposing a parent scope automatically cascades disposal to any open child scopes first.
   */
  createScope(configure?: ScopeConfigureCallback): Scope {
    this.assertNotDisposed("create a child scope from");

    const configurator = new ScopeConfigurator(this.registry);
    if (configure !== undefined) {
      configure(configurator);
    }

    const child = new Scope(
      this.registry,
      this.interceptors,
      this,
      configurator.buildValues(),
    );
    this.#children.add(child);
    return child;
  }

  /**
   * Synchronously resolves the primary binding registered for `token`.
   */
  resolve<T>(token: Token<T>): T {
    this.assertNotDisposed("resolve from");
    return this.#resolveInternal(token, ResolutionContext.empty());
  }

  /**
   * Asynchronously resolves the primary binding registered for `token`.
   */
  async resolveAsync<T>(token: Token<T>): Promise<T> {
    this.assertNotDisposed("resolve from");
    return await this.#resolveInternalAsync(token, ResolutionContext.empty());
  }

  /**
   * Synchronously resolves `token`, returning `undefined` if not bound
   * (or if `token` is an external slot not provided in scope).
   */
  resolveOptional<T>(token: Token<T>): T | undefined {
    this.assertNotDisposed("resolve from");
    if (!this.#isResolvable(token)) {
      return undefined;
    }
    return this.#resolveInternal(token, ResolutionContext.empty());
  }

  /**
   * Asynchronously resolves `token`, returning `undefined` if not bound
   * (or if `token` is an external slot not provided in scope).
   */
  async resolveOptionalAsync<T>(token: Token<T>): Promise<T | undefined> {
    this.assertNotDisposed("resolve from");
    if (!this.#isResolvable(token)) {
      return undefined;
    }
    return await this.#resolveInternalAsync(token, ResolutionContext.empty());
  }

  /**
   * Synchronously resolves all bindings registered for `token` (`[]` if none).
   */
  resolveMany<T>(token: Token<T>): readonly T[] {
    this.assertNotDisposed("resolve from");
    return this.#resolveManyInternal(token, ResolutionContext.empty());
  }

  /**
   * Asynchronously resolves all bindings registered for `token` (`[]` if none).
   */
  async resolveManyAsync<T>(token: Token<T>): Promise<readonly T[]> {
    this.assertNotDisposed("resolve from");
    return await this.#resolveManyInternalAsync(token, ResolutionContext.empty());
  }

  /**
   * Returns `true` if `token` has a resolvable binding (or provided external value)
   * in this scope.
   */
  has(token: Token<unknown>): boolean {
    this.assertNotDisposed("query");
    return this.#isResolvable(token);
  }

  /**
   * Synchronously disposes all open child scopes (LIFO) followed by this scope's
   * tracked resources (LIFO). Idempotent on subsequent calls.
   *
   * @throws `AsyncDisposalRequiredError` if any tracked resource or child scope requires async disposal.
   */
  dispose(): void {
    if (this.#disposed) {
      return;
    }

    if (this.#requiresAsyncDisposal()) {
      throw new AsyncDisposalRequiredError();
    }

    this.#disposed = true;
    this.#detachFromParent();

    const errors: unknown[] = [];
    const children = Array.from(this.#children).reverse();
    this.#children.clear();

    for (const child of children) {
      try {
        child.dispose();
      } catch (error: unknown) {
        errors.push(error);
      }
    }

    try {
      this.#disposalTracker.dispose();
    } catch (error: unknown) {
      if (error instanceof AggregateError) {
        errors.push(...error.errors);
      } else {
        errors.push(error);
      }
    }

    this.#clearState();
    this.#rethrowErrors(errors);
  }

  /**
   * Asynchronously disposes all open child scopes (LIFO) followed by this scope's
   * tracked resources (LIFO). Idempotent on subsequent calls.
   */
  async disposeAsync(): Promise<void> {
    if (this.#disposed) {
      return;
    }

    this.#disposed = true;
    this.#detachFromParent();

    const errors: unknown[] = [];
    const children = Array.from(this.#children).reverse();
    this.#children.clear();

    for (const child of children) {
      try {
        await child.disposeAsync();
      } catch (error: unknown) {
        errors.push(error);
      }
    }

    try {
      await this.#disposalTracker.disposeAsync();
    } catch (error: unknown) {
      if (error instanceof AggregateError) {
        errors.push(...error.errors);
      } else {
        errors.push(error);
      }
    }

    if (this.#pendingUnwindDisposals.size > 0) {
      const pending = Array.from(this.#pendingUnwindDisposals);
      this.#pendingUnwindDisposals.clear();
      await Promise.all(pending);
    }

    this.#clearState();
    this.#rethrowErrors(errors);
  }

  /**
   * Standard ES Explicit Resource Management hook (`using scope = ...`).
   */
  [Symbol.dispose](): void {
    this.dispose();
  }

  /**
   * Standard ES Explicit Resource Management async hook (`await using scope = ...`).
   */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.disposeAsync();
  }

  protected assertNotDisposed(operation: string): void {
    if (this.#disposed) {
      throw new DisposedScopeError(operation);
    }
  }

  protected async resolveSingleBindingAsync<T>(binding: BindingDefinition<T>): Promise<T> {
    this.assertNotDisposed("resolve from");
    return await this.#resolveBindingAsync(binding, ResolutionContext.empty());
  }

  #resolveInternal<T>(token: Token<T>, context: ResolutionContext): T {
    const binding = this.registry.getPrimaryBinding(token);
    if (binding === undefined) {
      if (token.id === ScopeFactoryToken.id) {
        return this.#root.#getIntrinsicScopeFactory() as T;
      }
      throw new BindingNotFoundError(token, context.path);
    }
    return this.#resolveBindingSync(binding, context);
  }

  async #resolveInternalAsync<T>(token: Token<T>, context: ResolutionContext): Promise<T> {
    const binding = this.registry.getPrimaryBinding(token);
    if (binding === undefined) {
      if (token.id === ScopeFactoryToken.id) {
        return this.#root.#getIntrinsicScopeFactory() as T;
      }
      throw new BindingNotFoundError(token, context.path);
    }
    return await this.#resolveBindingAsync(binding, context);
  }

  #resolveManyInternal<T>(token: Token<T>, context: ResolutionContext): readonly T[] {
    const bindings = this.registry.getBindings(token);
    if (bindings === undefined || bindings.length === 0) {
      if (token.id === ScopeFactoryToken.id) {
        return Object.freeze([this.#root.#getIntrinsicScopeFactory() as T]);
      }
      return Object.freeze([]);
    }
    const results: T[] = [];
    for (const binding of bindings) {
      results.push(this.#resolveBindingSync(binding, context));
    }
    return Object.freeze(results);
  }

  async #resolveManyInternalAsync<T>(
    token: Token<T>,
    context: ResolutionContext,
  ): Promise<readonly T[]> {
    const bindings = this.registry.getBindings(token);
    if (bindings === undefined || bindings.length === 0) {
      if (token.id === ScopeFactoryToken.id) {
        return Object.freeze([this.#root.#getIntrinsicScopeFactory() as T]);
      }
      return Object.freeze([]);
    }
    const results: T[] = [];
    for (const binding of bindings) {
      results.push(await this.#resolveBindingAsync(binding, context));
    }
    return Object.freeze(results);
  }

  #resolveBindingSync<T>(binding: BindingDefinition<T>, context: ResolutionContext): T {
    if (binding.provider.isAsync || this.registry.requiresAsync(binding.token)) {
      throw new AsyncResolutionRequiredError(binding.token);
    }

    const nextContext = context.enter(binding);
    if (
      this.#parent === undefined &&
      !this.#allowScopedOnRoot &&
      binding.lifetime === Lifetime.Scoped
    ) {
      throw new ScopedResolutionError(binding.token);
    }

    const invocation: ResolutionInvocation = {
      token: binding.token,
      binding,
      path: nextContext.path,
      isAsync: false,
    };

    return runSyncInterceptors(this.interceptors, invocation, () => {
      // Undecorated aliases delegate directly without duplicating cache or disposal
      if (binding.provider.kind === "alias" && binding.decoratorCount === 0) {
        const constructionState = { active: true };
        try {
          return binding.provider.create(
            this.#createProviderContext(this, binding, nextContext, [], constructionState),
          );
        } finally {
          constructionState.active = false;
        }
      }

      // Undecorated external bindings resolve directly from scope/ancestor external map
      if (binding.isExternal && binding.decoratorCount === 0) {
        const constructionState = { active: true };
        try {
          return binding.provider.create(
            this.#createProviderContext(this, binding, nextContext, [], constructionState),
          );
        } finally {
          constructionState.active = false;
        }
      }

      // Scoped bindings (including decorated bindExternal().asScoped()) always live on
      // the resolving Scope so child scopes never share wrappers or leak Scoped/dynamic
      // decorator dependencies across scopes (and never cache Scoped wrappers on root).
      // Decorated bindExternal().asSingleton() lives on the external owner scope (root
      // when configured via configureRoot).
      const targetScope =
        binding.lifetime === Lifetime.Singleton
          ? binding.isExternal
            ? this.#findExternalOwnerScope(binding.token)
            : this.#root
          : this;

      const manager = LIFETIME_MANAGERS[binding.lifetime];
      return manager.resolve(binding, targetScope.#storageContext, () => {
        const trackedResources: TrackedResource[] = [];
        const constructionState = { active: true };
        try {
          const instance = binding.provider.create(
            this.#createProviderContext(
              targetScope,
              binding,
              nextContext,
              trackedResources,
              constructionState,
            ),
          );
          return { instance, trackedResources };
        } catch (error: unknown) {
          if (trackedResources.length > 0) {
            const pending = unwindResourcesLifoSync(trackedResources);
            if (pending !== undefined) {
              targetScope.#trackPendingUnwind(pending);
            }
          }
          throw error;
        } finally {
          constructionState.active = false;
        }
      });
    });
  }

  async #resolveBindingAsync<T>(
    binding: BindingDefinition<T>,
    context: ResolutionContext,
  ): Promise<T> {
    const nextContext = context.enter(binding);
    if (
      this.#parent === undefined &&
      !this.#allowScopedOnRoot &&
      binding.lifetime === Lifetime.Scoped
    ) {
      throw new ScopedResolutionError(binding.token);
    }

    const invocation: ResolutionInvocation = {
      token: binding.token,
      binding,
      path: nextContext.path,
      isAsync: true,
    };

    return await runAsyncInterceptors(this.interceptors, invocation, async () => {
      if (binding.provider.kind === "alias" && binding.decoratorCount === 0) {
        const constructionState = { active: true };
        try {
          return await binding.provider.createAsync(
            this.#createProviderContext(this, binding, nextContext, [], constructionState),
          );
        } finally {
          constructionState.active = false;
        }
      }

      if (binding.isExternal && binding.decoratorCount === 0) {
        const constructionState = { active: true };
        try {
          return await binding.provider.createAsync(
            this.#createProviderContext(this, binding, nextContext, [], constructionState),
          );
        } finally {
          constructionState.active = false;
        }
      }

      const targetScope =
        binding.lifetime === Lifetime.Singleton
          ? binding.isExternal
            ? this.#findExternalOwnerScope(binding.token)
            : this.#root
          : this;

      const manager = LIFETIME_MANAGERS[binding.lifetime];
      return await manager.resolveAsync(
        binding,
        targetScope.#storageContext,
        async (): Promise<AsyncCreationResult<T>> => {
          const trackedResources: TrackedResource[] = [];
          const constructionState = { active: true };
          try {
            const instance = await binding.provider.createAsync(
              this.#createProviderContext(
                targetScope,
                binding,
                nextContext,
                trackedResources,
                constructionState,
              ),
            );
            return { instance, trackedResources };
          } catch (error: unknown) {
            if (trackedResources.length > 0) {
              try {
                await disposeResourcesLifoAsync(trackedResources);
              } catch {
                // Preserve original creation error while ensuring intermediate resources are released
              }
            }
            throw error;
          } finally {
            constructionState.active = false;
          }
        },
      );
    });
  }

  #createProviderContext(
    ownerScope: Scope,
    ownerBinding: BindingDefinition<unknown>,
    context: ResolutionContext,
    trackedResources: TrackedResource[],
    constructionState: { active: boolean },
  ): ProviderResolutionContext {
    const getResolverContext = (): ResolutionContext =>
      constructionState.active ? context : context.toRetainedResolverContext();

    const scopedResolver: ServiceResolver = {
      resolve: <T>(token: Token<T>): T => {
        ownerScope.assertNotDisposed("resolve from");
        return ownerScope.#resolveInternal(token, getResolverContext());
      },
      resolveAsync: async <T>(token: Token<T>): Promise<T> => {
        ownerScope.assertNotDisposed("resolve from");
        return await ownerScope.#resolveInternalAsync(token, getResolverContext());
      },
      resolveOptional: <T>(token: Token<T>): T | undefined => {
        ownerScope.assertNotDisposed("resolve from");
        if (!ownerScope.#isResolvable(token)) {
          return undefined;
        }
        return ownerScope.#resolveInternal(token, getResolverContext());
      },
      resolveOptionalAsync: async <T>(token: Token<T>): Promise<T | undefined> => {
        ownerScope.assertNotDisposed("resolve from");
        if (!ownerScope.#isResolvable(token)) {
          return undefined;
        }
        return await ownerScope.#resolveInternalAsync(token, getResolverContext());
      },
      resolveMany: <T>(token: Token<T>): readonly T[] => {
        ownerScope.assertNotDisposed("resolve from");
        return ownerScope.#resolveManyInternal(token, getResolverContext());
      },
      resolveManyAsync: async <T>(token: Token<T>): Promise<readonly T[]> => {
        ownerScope.assertNotDisposed("resolve from");
        return await ownerScope.#resolveManyInternalAsync(token, getResolverContext());
      },
      has: (token: Token<unknown>): boolean => ownerScope.has(token),
    };

    return {
      resolver: scopedResolver,
      resolveDescriptor: <T>(descriptor: DependencyDescriptor<T>): T =>
        ownerScope.#resolveDescriptorSync(descriptor, context),
      resolveDescriptorAsync: async <T>(descriptor: DependencyDescriptor<T>): Promise<T> =>
        await ownerScope.#resolveDescriptorAsync(descriptor, context),
      resolveAlias: <T>(target: Token<T>): T => ownerScope.#resolveInternal(target, context),
      resolveAliasAsync: async <T>(target: Token<T>): Promise<T> =>
        await ownerScope.#resolveInternalAsync(target, context),
      resolveExternal: <T>(token: Token<T>): T => ownerScope.#lookupExternalValue(token),
      getScopeFactory: (): ScopeFactory => ownerScope.#root.#getIntrinsicScopeFactory(),
      trackInnerOwned: (instance: unknown): void => {
        if (ownerBinding.ownedByContainer) {
          trackedResources.push({ instance, hook: ownerBinding.disposeHook });
        }
      },
      trackDecoratorWrapper: (wrapper: unknown, innerValue: unknown): void => {
        if (wrapper !== innerValue) {
          trackedResources.push({ instance: wrapper, hook: undefined });
        }
      },
    };
  }

  #resolveDescriptorSync<T>(descriptor: DependencyDescriptor<T>, context: ResolutionContext): T {
    switch (descriptor.kind) {
      case "required":
        return this.#resolveInternal(descriptor.token as Token<T>, context);
      case "optional": {
        if (!this.#isResolvable(descriptor.token)) {
          return undefined as T;
        }
        return this.#resolveInternal(descriptor.token as Token<T>, context);
      }
      case "many":
        return this.#resolveManyInternal(descriptor.token, context) as T;
      case "lazy": {
        const pinnedScope = this;
        const targetToken = descriptor.token;
        const thunk = (): unknown => {
          pinnedScope.assertNotDisposed("invoke lazy dependency on");
          return pinnedScope.resolve(targetToken);
        };
        return thunk as T;
      }
      case "lazy-async": {
        const pinnedScope = this;
        const targetToken = descriptor.token;
        const asyncThunk = async (): Promise<unknown> => {
          pinnedScope.assertNotDisposed("invoke lazy-async dependency on");
          return await pinnedScope.resolveAsync(targetToken);
        };
        return asyncThunk as T;
      }
    }
  }

  async #resolveDescriptorAsync<T>(
    descriptor: DependencyDescriptor<T>,
    context: ResolutionContext,
  ): Promise<T> {
    switch (descriptor.kind) {
      case "required":
        return await this.#resolveInternalAsync(descriptor.token as Token<T>, context);
      case "optional": {
        if (!this.#isResolvable(descriptor.token)) {
          return undefined as T;
        }
        return await this.#resolveInternalAsync(descriptor.token as Token<T>, context);
      }
      case "many":
        return (await this.#resolveManyInternalAsync(descriptor.token, context)) as T;
      case "lazy": {
        const pinnedScope = this;
        const targetToken = descriptor.token;
        const thunk = (): unknown => {
          pinnedScope.assertNotDisposed("invoke lazy dependency on");
          return pinnedScope.resolve(targetToken);
        };
        return thunk as T;
      }
      case "lazy-async": {
        const pinnedScope = this;
        const targetToken = descriptor.token;
        const asyncThunk = async (): Promise<unknown> => {
          pinnedScope.assertNotDisposed("invoke lazy-async dependency on");
          return await pinnedScope.resolveAsync(targetToken);
        };
        return asyncThunk as T;
      }
    }
  }

  #findExternalOwnerScope(token: Token<unknown>): Scope {
    let cursor: Scope | undefined = this;
    while (cursor !== undefined) {
      if (cursor.#externalValues.has(token.id)) {
        return cursor;
      }
      cursor = cursor.#parent;
    }
    throw new ExternalBindingNotProvidedError(token);
  }

  #hasExternalValue(token: Token<unknown>): boolean {
    let cursor: Scope | undefined = this;
    while (cursor !== undefined) {
      if (cursor.#externalValues.has(token.id)) {
        return true;
      }
      cursor = cursor.#parent;
    }
    return false;
  }

  #isResolvable(token: Token<unknown>): boolean {
    if (token.id === ScopeFactoryToken.id && !this.registry.has(token)) {
      return true;
    }
    if (!this.registry.has(token)) {
      return false;
    }
    if (this.registry.isExternal(token)) {
      return this.#hasExternalValue(token);
    }
    return true;
  }

  #getIntrinsicScopeFactory(): ScopeFactory {
    if (this.#intrinsicScopeFactory === undefined) {
      this.#intrinsicScopeFactory = Object.freeze({
        createScope: (configure?: ScopeConfigureCallback): Scope => this.createScope(configure),
      });
    }
    return this.#intrinsicScopeFactory;
  }

  #trackPendingUnwind(promise: Promise<void>): void {
    this.#pendingUnwindDisposals.add(promise);
    void promise.finally(() => {
      this.#pendingUnwindDisposals.delete(promise);
    });
  }

  #lookupExternalValue<T>(token: Token<T>): T {
    const owner = this.#findExternalOwnerScope(token);
    return owner.#externalValues.get(token.id) as T;
  }

  #findBindingByTokenId(tokenId: symbol): BindingDefinition<unknown> | undefined {
    for (const binding of this.registry.getAllBindings()) {
      if (binding.token.id === tokenId) {
        return binding;
      }
    }
    return undefined;
  }

  #requiresAsyncDisposal(): boolean {
    for (const child of this.#children) {
      if (child.#requiresAsyncDisposal()) {
        return true;
      }
    }
    return this.#disposalTracker.requiresAsyncDisposal();
  }

  #detachFromParent(): void {
    if (this.#parent !== undefined) {
      this.#parent.#children.delete(this);
    }
  }

  #clearState(): void {
    this.#instances.clear();
    this.#pending.clear();
    this.#externalValues.clear();
  }

  #rethrowErrors(errors: readonly unknown[]): void {
    if (errors.length === 1) {
      throw errors[0];
    }
    if (errors.length > 1) {
      throw new AggregateError(
        errors,
        `${errors.length} errors occurred while disposing scope.`,
      );
    }
  }
}
