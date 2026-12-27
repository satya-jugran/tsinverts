import { DisposedScopeError } from "../core/errors.js";
import { Lifetime, type LifetimeValue } from "../core/lifetime.js";
import type { BindingDefinition } from "../registration/binding.js";
import { disposeResourcesLifoAsync, type TrackedResource } from "./disposal-tracker.js";

/**
 * Result of looking up a cached service instance in a scope.
 */
export type CacheLookupResult =
  | { readonly found: true; readonly value: unknown }
  | { readonly found: false };

/**
 * Internal storage bridge passed by a {@link Scope} to {@link LifetimeManager}
 * strategies without exposing cache mutators on `Scope`'s public surface.
 */
export interface LifetimeStorageContext {
  readonly root: LifetimeStorageContext;
  readonly isDisposed: boolean;
  getCached(bindingId: symbol): CacheLookupResult;
  setCached(bindingId: symbol, value: unknown): void;
  getPending(bindingId: symbol): Promise<unknown> | undefined;
  setPending(bindingId: symbol, promise: Promise<unknown>): void;
  deletePending(bindingId: symbol): void;
  trackResource(instance: unknown, hook?: ((instance: unknown) => void | Promise<void>) | undefined): void;
}

/**
 * Result returned by async provider execution alongside any intermediate
 * resources created during decorated resolution.
 */
export interface AsyncCreationResult<T> {
  readonly instance: T;
  readonly trackedResources: readonly TrackedResource[];
}

/**
 * Abstract strategy governing instance caching, async deduplication, and
 * disposal ownership for a {@link LifetimeValue}.
 */
export abstract class LifetimeManager {
  abstract readonly lifetime: LifetimeValue;

  abstract resolve<T>(
    binding: BindingDefinition<T>,
    scope: LifetimeStorageContext,
    create: () => { readonly instance: T; readonly trackedResources: readonly TrackedResource[] },
  ): T;

  abstract resolveAsync<T>(
    binding: BindingDefinition<T>,
    scope: LifetimeStorageContext,
    createAsync: () => Promise<AsyncCreationResult<T>>,
  ): Promise<T>;

  protected commitSync<T>(
    binding: BindingDefinition<T>,
    target: LifetimeStorageContext,
    instance: T,
    trackedResources: readonly TrackedResource[],
    cache: boolean,
  ): T {
    if (cache) {
      target.setCached(binding.id, instance);
    }
    this.#commitResources(binding, target, instance, trackedResources);
    return instance;
  }

  protected async commitOrDisposeAsync<T>(
    binding: BindingDefinition<T>,
    target: LifetimeStorageContext,
    result: AsyncCreationResult<T>,
    cache: boolean,
  ): Promise<T> {
    if (target.isDisposed) {
      const orphans = this.#collectResources(binding, result.instance, result.trackedResources);
      try {
        await disposeResourcesLifoAsync(orphans);
      } catch (disposeError: unknown) {
        throw new DisposedScopeError("complete async resolution on", { cause: disposeError });
      }
      throw new DisposedScopeError("complete async resolution on");
    }

    if (cache) {
      target.setCached(binding.id, result.instance);
    }
    this.#commitResources(binding, target, result.instance, result.trackedResources);
    return result.instance;
  }

  #collectResources<T>(
    binding: BindingDefinition<T>,
    instance: T,
    trackedResources: readonly TrackedResource[],
  ): readonly TrackedResource[] {
    if (binding.decoratorCount > 0) {
      return trackedResources;
    }
    if (binding.ownedByContainer) {
      return [{ instance, hook: binding.disposeHook }];
    }
    return [];
  }

  #commitResources<T>(
    binding: BindingDefinition<T>,
    target: LifetimeStorageContext,
    instance: T,
    trackedResources: readonly TrackedResource[],
  ): void {
    const entries = this.#collectResources(binding, instance, trackedResources);
    for (const entry of entries) {
      target.trackResource(entry.instance, entry.hook);
    }
  }
}

/**
 * Stores one shared instance on the root {@link Container}, with in-flight
 * async promise deduplication, failure eviction, and post-disposal leak prevention.
 */
export class SingletonLifetime extends LifetimeManager {
  override readonly lifetime: LifetimeValue = Lifetime.Singleton;

  override resolve<T>(
    binding: BindingDefinition<T>,
    scope: LifetimeStorageContext,
    create: () => { readonly instance: T; readonly trackedResources: readonly TrackedResource[] },
  ): T {
    const target = scope.root;
    const cached = target.getCached(binding.id);
    if (cached.found) {
      return cached.value as T;
    }
    const created = create();
    return this.commitSync(binding, target, created.instance, created.trackedResources, true);
  }

  override resolveAsync<T>(
    binding: BindingDefinition<T>,
    scope: LifetimeStorageContext,
    createAsync: () => Promise<AsyncCreationResult<T>>,
  ): Promise<T> {
    const target = scope.root;
    const cached = target.getCached(binding.id);
    if (cached.found) {
      return Promise.resolve(cached.value as T);
    }

    const pending = target.getPending(binding.id);
    if (pending !== undefined) {
      return pending as Promise<T>;
    }

    const promise = (async (): Promise<T> => {
      try {
        const created = await createAsync();
        return await this.commitOrDisposeAsync(binding, target, created, true);
      } finally {
        target.deletePending(binding.id);
      }
    })();

    target.setPending(binding.id, promise);
    return promise;
  }
}

/**
 * Stores one instance per {@link Scope}, with in-flight async promise
 * deduplication, failure eviction, and post-disposal leak prevention.
 */
export class ScopedLifetime extends LifetimeManager {
  override readonly lifetime: LifetimeValue = Lifetime.Scoped;

  override resolve<T>(
    binding: BindingDefinition<T>,
    scope: LifetimeStorageContext,
    create: () => { readonly instance: T; readonly trackedResources: readonly TrackedResource[] },
  ): T {
    const cached = scope.getCached(binding.id);
    if (cached.found) {
      return cached.value as T;
    }
    const created = create();
    return this.commitSync(binding, scope, created.instance, created.trackedResources, true);
  }

  override resolveAsync<T>(
    binding: BindingDefinition<T>,
    scope: LifetimeStorageContext,
    createAsync: () => Promise<AsyncCreationResult<T>>,
  ): Promise<T> {
    const cached = scope.getCached(binding.id);
    if (cached.found) {
      return Promise.resolve(cached.value as T);
    }

    const pending = scope.getPending(binding.id);
    if (pending !== undefined) {
      return pending as Promise<T>;
    }

    const promise = (async (): Promise<T> => {
      try {
        const created = await createAsync();
        return await this.commitOrDisposeAsync(binding, scope, created, true);
      } finally {
        scope.deletePending(binding.id);
      }
    })();

    scope.setPending(binding.id, promise);
    return promise;
  }
}

/**
 * Creates a fresh instance on every resolution. Disposable instances are
 * tracked by the resolving {@link Scope} by default (unless opted out via
 * `.ownedByContainer(false)`).
 */
export class TransientLifetime extends LifetimeManager {
  override readonly lifetime: LifetimeValue = Lifetime.Transient;

  override resolve<T>(
    binding: BindingDefinition<T>,
    scope: LifetimeStorageContext,
    create: () => { readonly instance: T; readonly trackedResources: readonly TrackedResource[] },
  ): T {
    const created = create();
    return this.commitSync(binding, scope, created.instance, created.trackedResources, false);
  }

  override async resolveAsync<T>(
    binding: BindingDefinition<T>,
    scope: LifetimeStorageContext,
    createAsync: () => Promise<AsyncCreationResult<T>>,
  ): Promise<T> {
    const created = await createAsync();
    return await this.commitOrDisposeAsync(binding, scope, created, false);
  }
}

/**
 * Registry mapping each {@link LifetimeValue} to its stateless {@link LifetimeManager} instance.
 */
export const LIFETIME_MANAGERS: Readonly<Record<LifetimeValue, LifetimeManager>> = Object.freeze({
  [Lifetime.Singleton]: new SingletonLifetime(),
  [Lifetime.Scoped]: new ScopedLifetime(),
  [Lifetime.Transient]: new TransientLifetime(),
});
