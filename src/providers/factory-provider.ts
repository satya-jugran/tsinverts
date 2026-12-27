import { AsyncResolutionRequiredError } from "../core/errors.js";
import type { AnyDependencyDescriptor, Token } from "../core/token.js";
import type { ServiceResolver } from "../core/types.js";
import {
  ProviderStrategy,
  type ProviderKind,
  type ProviderResolutionContext,
} from "./provider-strategy.js";

/**
 * Synchronous factory provider whose parameters are inferred directly from
 * its declared dependency tuple.
 */
export class FactoryProvider<T> extends ProviderStrategy<T> {
  override readonly kind: ProviderKind = "factory";
  override readonly isAsync: boolean = false;
  override readonly dependencies: readonly AnyDependencyDescriptor[];
  readonly #factory: (...args: unknown[]) => T;

  constructor(
    factory: (...args: unknown[]) => T,
    dependencies: readonly AnyDependencyDescriptor[],
  ) {
    super();
    this.#factory = factory;
    this.dependencies = Object.freeze([...dependencies]);
  }

  override create(context: ProviderResolutionContext): T {
    const args: unknown[] = [];
    for (const dep of this.dependencies) {
      args.push(context.resolveDescriptor(dep));
    }
    return this.#factory(...args);
  }

  override async createAsync(context: ProviderResolutionContext): Promise<T> {
    const args: unknown[] = [];
    for (const dep of this.dependencies) {
      args.push(await context.resolveDescriptorAsync(dep));
    }
    return this.#factory(...args);
  }
}

/**
 * Asynchronous factory provider whose parameters are inferred directly from
 * its declared dependency tuple.
 */
export class AsyncFactoryProvider<T> extends ProviderStrategy<T> {
  override readonly kind: ProviderKind = "async-factory";
  override readonly isAsync: boolean = true;
  override readonly dependencies: readonly AnyDependencyDescriptor[];
  readonly #token: Token<T>;
  readonly #factory: (...args: unknown[]) => Promise<T>;

  constructor(
    token: Token<T>,
    factory: (...args: unknown[]) => Promise<T>,
    dependencies: readonly AnyDependencyDescriptor[],
  ) {
    super();
    this.#token = token;
    this.#factory = factory;
    this.dependencies = Object.freeze([...dependencies]);
  }

  override create(): T {
    throw new AsyncResolutionRequiredError(this.#token);
  }

  override async createAsync(context: ProviderResolutionContext): Promise<T> {
    const args: unknown[] = [];
    for (const dep of this.dependencies) {
      args.push(await context.resolveDescriptorAsync(dep));
    }
    return await this.#factory(...args);
  }
}

/**
 * Synchronous factory provider receiving the active {@link ServiceResolver}
 * for genuinely dynamic resolution patterns.
 */
export class DynamicFactoryProvider<T> extends ProviderStrategy<T> {
  override readonly kind: ProviderKind = "dynamic-factory";
  override readonly isAsync: boolean = false;
  override readonly dependencies: readonly AnyDependencyDescriptor[] = Object.freeze([]);
  readonly #factory: (resolver: ServiceResolver) => T;

  constructor(factory: (resolver: ServiceResolver) => T) {
    super();
    this.#factory = factory;
  }

  override create(context: ProviderResolutionContext): T {
    return this.#factory(context.resolver);
  }

  override async createAsync(context: ProviderResolutionContext): Promise<T> {
    return this.#factory(context.resolver);
  }
}

/**
 * Asynchronous factory provider receiving the active {@link ServiceResolver}
 * for genuinely dynamic async resolution patterns.
 */
export class AsyncDynamicFactoryProvider<T> extends ProviderStrategy<T> {
  override readonly kind: ProviderKind = "async-dynamic-factory";
  override readonly isAsync: boolean = true;
  override readonly dependencies: readonly AnyDependencyDescriptor[] = Object.freeze([]);
  readonly #token: Token<T>;
  readonly #factory: (resolver: ServiceResolver) => Promise<T>;

  constructor(token: Token<T>, factory: (resolver: ServiceResolver) => Promise<T>) {
    super();
    this.#token = token;
    this.#factory = factory;
  }

  override create(): T {
    throw new AsyncResolutionRequiredError(this.#token);
  }

  override async createAsync(context: ProviderResolutionContext): Promise<T> {
    return await this.#factory(context.resolver);
  }
}
