import type { AnyDependencyDescriptor } from "../core/token.js";
import type { ConcreteConstructor } from "../core/types.js";
import {
  ProviderStrategy,
  type ProviderKind,
  type ProviderResolutionContext,
} from "./provider-strategy.js";

/**
 * Instantiates a concrete class using compile-time verified constructor dependencies.
 */
export class ClassProvider<T> extends ProviderStrategy<T> {
  override readonly kind: ProviderKind = "class";
  override readonly isAsync: boolean = false;
  override readonly dependencies: readonly AnyDependencyDescriptor[];
  readonly #ctor: ConcreteConstructor<T>;

  constructor(
    ctor: ConcreteConstructor<T>,
    dependencies: readonly AnyDependencyDescriptor[],
  ) {
    super();
    this.#ctor = ctor;
    this.dependencies = Object.freeze([...dependencies]);
  }

  override create(context: ProviderResolutionContext): T {
    const args: unknown[] = [];
    for (const dep of this.dependencies) {
      args.push(context.resolveDescriptor(dep));
    }
    return new this.#ctor(...args);
  }

  override async createAsync(context: ProviderResolutionContext): Promise<T> {
    const args: unknown[] = [];
    for (const dep of this.dependencies) {
      args.push(await context.resolveDescriptorAsync(dep));
    }
    return new this.#ctor(...args);
  }
}
