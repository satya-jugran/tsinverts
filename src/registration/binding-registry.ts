import type { Token } from "../core/token.js";
import type { BindingDefinition } from "./binding.js";

/**
 * Immutable compiled registry holding all finalized single and multi-bindings
 * for a built {@link Container}.
 */
export class BindingRegistry {
  readonly #bindingsByToken: ReadonlyMap<symbol, readonly BindingDefinition<unknown>[]>;
  readonly #allBindings: readonly BindingDefinition<unknown>[];
  readonly #asyncTokens: ReadonlySet<symbol>;

  constructor(
    bindingsByToken: ReadonlyMap<symbol, readonly BindingDefinition<unknown>[]>,
    asyncTokens: ReadonlySet<symbol>,
  ) {
    const frozenMap = new Map<symbol, readonly BindingDefinition<unknown>[]>();
    const all: BindingDefinition<unknown>[] = [];

    for (const [tokenId, list] of bindingsByToken.entries()) {
      const frozenList = Object.freeze([...list]);
      frozenMap.set(tokenId, frozenList);
      for (const item of frozenList) {
        all.push(item);
      }
    }

    this.#bindingsByToken = frozenMap;
    this.#allBindings = Object.freeze(all);
    this.#asyncTokens = new Set(asyncTokens);
    Object.freeze(this);
  }

  /**
   * Returns all bindings registered for `token`, or `undefined` if none exist.
   */
  getBindings<T>(token: Token<T>): readonly BindingDefinition<T>[] | undefined {
    return this.#bindingsByToken.get(token.id) as readonly BindingDefinition<T>[] | undefined;
  }

  /**
   * Returns the single primary binding for `token`, or `undefined` if none exist.
   * For multi-bound tokens, returns the most recently registered binding.
   */
  getPrimaryBinding<T>(token: Token<T>): BindingDefinition<T> | undefined {
    const list = this.getBindings(token);
    if (list === undefined || list.length === 0) {
      return undefined;
    }
    return list[list.length - 1];
  }

  /**
   * Returns `true` if at least one binding is registered for `token`.
   */
  has(token: Token<unknown>): boolean {
    const list = this.#bindingsByToken.get(token.id);
    return list !== undefined && list.length > 0;
  }

  /**
   * Returns `true` if `token` is declared as an external scope slot.
   */
  isExternal(token: Token<unknown>): boolean {
    const primary = this.getPrimaryBinding(token);
    return primary !== undefined && primary.isExternal;
  }

  /**
   * Returns `true` if `token` (or any transitive dependency) requires async resolution.
   */
  requiresAsync(token: Token<unknown>): boolean {
    return this.#asyncTokens.has(token.id);
  }

  /**
   * Returns all compiled bindings in registration order.
   */
  getAllBindings(): readonly BindingDefinition<unknown>[] {
    return this.#allBindings;
  }

  /**
   * Returns all registered token symbol keys.
   */
  getAllTokenIds(): readonly symbol[] {
    return Array.from(this.#bindingsByToken.keys());
  }
}
