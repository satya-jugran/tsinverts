import type { AnyDependencyDescriptor, Token } from "../core/token.js";
import {
  ProviderStrategy,
  type ProviderKind,
  type ProviderResolutionContext,
} from "./provider-strategy.js";

/**
 * Resolves a runtime value supplied externally when creating a {@link Scope}
 * (e.g., per-request context, `AbortSignal`, or database transaction).
 */
export class ExternalProvider<T> extends ProviderStrategy<T> {
  override readonly kind: ProviderKind = "external";
  override readonly isAsync: boolean = false;
  override readonly dependencies: readonly AnyDependencyDescriptor[] = Object.freeze([]);
  readonly token: Token<T>;

  constructor(token: Token<T>) {
    super();
    this.token = token;
  }

  override create(context: ProviderResolutionContext): T {
    return context.resolveExternal(this.token);
  }

  override async createAsync(context: ProviderResolutionContext): Promise<T> {
    return context.resolveExternal(this.token);
  }
}
