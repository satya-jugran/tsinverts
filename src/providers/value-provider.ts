import type { AnyDependencyDescriptor } from "../core/token.js";
import { ProviderStrategy, type ProviderKind } from "./provider-strategy.js";

/**
 * Returns a pre-constructed constant value or object instance.
 */
export class ValueProvider<T> extends ProviderStrategy<T> {
  override readonly kind: ProviderKind = "value";
  override readonly isAsync: boolean = false;
  override readonly dependencies: readonly AnyDependencyDescriptor[] = Object.freeze([]);
  readonly #value: T;

  constructor(value: T) {
    super();
    this.#value = value;
  }

  override create(): T {
    return this.#value;
  }

  override async createAsync(): Promise<T> {
    return this.#value;
  }
}
