import { AsyncResolutionRequiredError } from "../core/errors.js";
import type { AnyDependencyDescriptor, Token } from "../core/token.js";
import {
  ProviderStrategy,
  type ProviderKind,
  type ProviderResolutionContext,
} from "./provider-strategy.js";

/**
 * Wraps an inner {@link ProviderStrategy} with an OOP decorator (class or factory).
 *
 * Multiple decorators stack cleanly in registration order and participate in
 * startup graph validation and LIFO resource disposal while strictly preserving
 * the inner binding's `ownedByContainer` and `onDispose` contract.
 */
export class DecoratorProvider<T> extends ProviderStrategy<T> {
  override readonly kind: ProviderKind = "decorator";
  override readonly isAsync: boolean;
  override readonly dependencies: readonly AnyDependencyDescriptor[];
  readonly inner: ProviderStrategy<T>;
  readonly extraDependencies: readonly AnyDependencyDescriptor[];
  readonly #token: Token<T>;
  readonly #decoratorAsync: boolean;
  readonly #innerIsOwnableBase: boolean;
  readonly #wrap: (innerValue: T, args: unknown[]) => T | Promise<T>;

  constructor(
    token: Token<T>,
    inner: ProviderStrategy<T>,
    extraDependencies: readonly AnyDependencyDescriptor[],
    wrap: (innerValue: T, args: unknown[]) => T | Promise<T>,
    decoratorAsync: boolean,
  ) {
    super();
    this.#token = token;
    this.inner = inner;
    this.extraDependencies = Object.freeze([...extraDependencies]);
    this.#wrap = wrap;
    this.#decoratorAsync = decoratorAsync;
    this.isAsync = inner.isAsync || decoratorAsync;
    // Nested DecoratorProviders already tracked their own inner base;
    // Alias & External bindings are owned/tracked by their target or providing scope.
    this.#innerIsOwnableBase =
      inner.kind !== "decorator" && inner.kind !== "alias" && inner.kind !== "external";
    this.dependencies = Object.freeze([...inner.dependencies, ...this.extraDependencies]);
  }

  override create(context: ProviderResolutionContext): T {
    if (this.isAsync) {
      throw new AsyncResolutionRequiredError(this.#token);
    }
    const innerValue = this.inner.create(context);
    if (this.#innerIsOwnableBase) {
      context.trackInnerOwned(innerValue);
    }
    const args: unknown[] = [];
    for (const dep of this.extraDependencies) {
      args.push(context.resolveDescriptor(dep));
    }
    const wrapped = this.#wrap(innerValue, args) as T;
    context.trackDecoratorWrapper(wrapped, innerValue);
    return wrapped;
  }

  override async createAsync(context: ProviderResolutionContext): Promise<T> {
    const innerValue = await this.inner.createAsync(context);
    if (this.#innerIsOwnableBase) {
      context.trackInnerOwned(innerValue);
    }
    const args: unknown[] = [];
    for (const dep of this.extraDependencies) {
      args.push(await context.resolveDescriptorAsync(dep));
    }
    const wrapped = this.#decoratorAsync
      ? await this.#wrap(innerValue, args)
      : (this.#wrap(innerValue, args) as T);
    context.trackDecoratorWrapper(wrapped, innerValue);
    return wrapped;
  }
}
