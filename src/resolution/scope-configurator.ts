import { InvalidBindingError } from "../core/errors.js";
import type { Token } from "../core/token.js";
import type { BindingRegistry } from "../registration/binding-registry.js";

/**
 * Scoped configuration helper passed to `container.createScope((s) => ...)`
 * for supplying runtime values declared via `ContainerBuilder.bindExternal()`.
 */
export class ScopeConfigurator {
  readonly #registry: BindingRegistry;
  readonly #values: Map<symbol, unknown> = new Map();

  constructor(registry: BindingRegistry) {
    this.#registry = registry;
  }

  /**
   * Returns `true` if `token` was declared with `ContainerBuilder.bindExternal()`.
   */
  hasExternal(token: Token<unknown>): boolean {
    return this.#registry.isExternal(token);
  }

  /**
   * Supplies the runtime value for an external token declared via `bindExternal()`.
   *
   * Uses `NoInfer<T>` so the value type is strictly checked against the token's
   * exact type `T`.
   *
   * @throws `InvalidBindingError` if `token` was not declared with `bindExternal()`.
   */
  provide<T>(token: Token<T>, value: NoInfer<T>): this {
    if (!this.#registry.isExternal(token)) {
      throw new InvalidBindingError(
        `Cannot provide runtime value for ${token.toString()} because it was not declared with bindExternal().`,
      );
    }
    this.#values.set(token.id, value);
    return this;
  }

  /**
   * Supplies the runtime value for `token` if and only if it was declared with
   * `bindExternal()`. Returns `true` when provided, or `false` if `token` is not
   * an external binding (without throwing).
   */
  tryProvide<T>(token: Token<T>, value: NoInfer<T>): boolean {
    if (!this.#registry.isExternal(token)) {
      return false;
    }
    this.#values.set(token.id, value);
    return true;
  }

  /**
   * Returns an immutable copy of all values provided during scope creation.
   */
  buildValues(): ReadonlyMap<symbol, unknown> {
    return new Map(this.#values);
  }
}
