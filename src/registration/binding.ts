import type { LifetimeValue } from "../core/lifetime.js";
import type { Token } from "../core/token.js";
import type { DisposeHook } from "../core/types.js";
import type { ProviderStrategy } from "../providers/provider-strategy.js";

/**
 * Initialization parameters for creating an immutable {@link BindingDefinition}.
 */
export interface BindingDefinitionInit<T> {
  readonly id?: symbol | undefined;
  readonly token: Token<T>;
  readonly provider: ProviderStrategy<T>;
  readonly lifetime: LifetimeValue;
  readonly explicitLifetime: boolean;
  readonly ownedByContainer: boolean;
  readonly disposeHook: DisposeHook<unknown> | undefined;
  readonly isMulti: boolean;
  readonly isExternal: boolean;
  readonly decoratorCount: number;
}

/**
 * Immutable value object describing how a {@link Token} is instantiated,
 * cached, and disposed by the container.
 */
export class BindingDefinition<T = unknown> {
  /** Unique symbol identifying this specific binding (distinguishes multi-bindings). */
  readonly id: symbol;
  readonly token: Token<T>;
  readonly provider: ProviderStrategy<T>;
  readonly lifetime: LifetimeValue;
  readonly explicitLifetime: boolean;
  readonly ownedByContainer: boolean;
  readonly disposeHook: DisposeHook<unknown> | undefined;
  readonly isMulti: boolean;
  readonly isExternal: boolean;
  readonly decoratorCount: number;

  constructor(init: BindingDefinitionInit<T>) {
    this.id = init.id ?? Symbol(`binding:${init.token.name}`);
    this.token = init.token;
    this.provider = init.provider;
    this.lifetime = init.lifetime;
    this.explicitLifetime = init.explicitLifetime;
    this.ownedByContainer = init.ownedByContainer;
    this.disposeHook = init.disposeHook;
    this.isMulti = init.isMulti;
    this.isExternal = init.isExternal;
    this.decoratorCount = init.decoratorCount;
    Object.freeze(this);
  }

  /**
   * Produces a derived {@link BindingDefinition} with a wrapped provider (e.g., for decoration).
   */
  withProvider(provider: ProviderStrategy<T>, decoratorCount: number): BindingDefinition<T> {
    return new BindingDefinition<T>({
      id: this.id,
      token: this.token,
      provider,
      lifetime: this.lifetime,
      explicitLifetime: this.explicitLifetime,
      // Preserve inner binding ownership strictly; decorator wrappers are tracked independently
      ownedByContainer: this.ownedByContainer,
      disposeHook: this.disposeHook,
      isMulti: this.isMulti,
      isExternal: this.isExternal,
      decoratorCount,
    });
  }

  /**
   * Produces a derived {@link BindingDefinition} with an updated effective lifetime.
   */
  withLifetime(lifetime: LifetimeValue): BindingDefinition<T> {
    return new BindingDefinition<T>({
      id: this.id,
      token: this.token,
      provider: this.provider,
      lifetime,
      explicitLifetime: this.explicitLifetime,
      ownedByContainer: this.ownedByContainer,
      disposeHook: this.disposeHook,
      isMulti: this.isMulti,
      isExternal: this.isExternal,
      decoratorCount: this.decoratorCount,
    });
  }
}
