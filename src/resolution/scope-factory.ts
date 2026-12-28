import { Token, type AnyDependencyDescriptor } from "../core/token.js";
import {
  ProviderStrategy,
  type ProviderKind,
  type ProviderResolutionContext,
} from "../providers/provider-strategy.js";
import type { Scope, ScopeConfigureCallback } from "./scope.js";

/**
 * Factory contract for creating isolated child {@link Scope}s from the root
 * {@link Container}. Safe to inject into `Singleton` services such as HTTP
 * adapters, message consumers, or background job workers.
 */
export interface ScopeFactory {
  /**
   * Creates a new child {@link Scope} off the root {@link Container}.
   */
  createScope(configure?: ScopeConfigureCallback): Scope;
}

/**
 * Built-in token automatically resolvable from every compiled {@link Container}
 * and {@link Scope} to inject a root {@link ScopeFactory}.
 *
 * Supports `decorate*()`, `toAlias()`, and `override(ScopeFactoryToken)`.
 */
export const ScopeFactoryToken: Token<ScopeFactory> = Token.create<ScopeFactory>("ScopeFactory");

/**
 * Internal provider strategy synthesized when {@link ScopeFactoryToken} is
 * decorated without an explicit binding or override.
 */
export class IntrinsicScopeFactoryProvider extends ProviderStrategy<ScopeFactory> {
  readonly kind: ProviderKind = "factory";
  readonly isAsync: boolean = false;
  readonly dependencies: readonly AnyDependencyDescriptor[] = Object.freeze([]);

  override create(context: ProviderResolutionContext): ScopeFactory {
    return context.getScopeFactory();
  }

  override async createAsync(context: ProviderResolutionContext): Promise<ScopeFactory> {
    return context.getScopeFactory();
  }
}
