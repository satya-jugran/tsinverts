import type { AnyDependencyDescriptor, Token } from "../core/token.js";
import {
  ProviderStrategy,
  type ProviderKind,
  type ProviderResolutionContext,
} from "./provider-strategy.js";

/**
 * Forwards resolution of one token to another (covariant) target token
 * without duplicating instances.
 */
export class AliasProvider<T> extends ProviderStrategy<T> {
  override readonly kind: ProviderKind = "alias";
  override readonly isAsync: boolean = false;
  override readonly dependencies: readonly AnyDependencyDescriptor[];
  /** Target token that produces the underlying instance. */
  readonly target: Token<T>;

  constructor(target: Token<T>) {
    super();
    this.target = target;
    this.dependencies = Object.freeze([target]);
  }

  override create(context: ProviderResolutionContext): T {
    return context.resolveAlias(this.target);
  }

  override async createAsync(context: ProviderResolutionContext): Promise<T> {
    return await context.resolveAliasAsync(this.target);
  }
}
