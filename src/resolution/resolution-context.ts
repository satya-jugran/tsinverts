import { CaptiveDependencyError, CircularDependencyError } from "../core/errors.js";
import { Lifetime } from "../core/lifetime.js";
import type { Token } from "../core/token.js";
import type { BindingDefinition } from "../registration/binding.js";

interface ActiveSingletonFrame {
  readonly token: Token<unknown>;
  readonly stackIndex: number;
}

/**
 * Immutable resolution call-stack value object tracking active bindings for
 * runtime cycle detection, runtime captive-dependency guarding, and formatted
 * error traces.
 *
 * Because every {@link enter} call returns a new immutable `ResolutionContext`
 * without mutating the parent context, concurrent async branches (e.g.
 * `Promise.all` inside `toAsyncDynamicFactory`) never corrupt each other's stack.
 */
export class ResolutionContext {
  readonly #stack: readonly Token<unknown>[];
  readonly #bindingIds: ReadonlySet<symbol>;
  readonly #activeSingleton: ActiveSingletonFrame | undefined;

  private constructor(
    stack: readonly Token<unknown>[],
    bindingIds: ReadonlySet<symbol>,
    activeSingleton: ActiveSingletonFrame | undefined,
  ) {
    this.#stack = Object.freeze([...stack]);
    this.#bindingIds = bindingIds;
    this.#activeSingleton = activeSingleton;
    Object.freeze(this);
  }

  /**
   * Creates an empty root resolution context.
   */
  static empty(): ResolutionContext {
    return new ResolutionContext([], new Set<symbol>(), undefined);
  }

  /**
   * Derives a post-construction {@link ResolutionContext} with an empty cycle
   * stack while preserving any active `Singleton` captive-dependency guard
   * inherited by this context (including across `Transient` intermediates).
   */
  toRetainedResolverContext(): ResolutionContext {
    if (this.#activeSingleton === undefined) {
      return ResolutionContext.empty();
    }
    return new ResolutionContext(
      [this.#activeSingleton.token],
      new Set<symbol>(),
      { token: this.#activeSingleton.token, stackIndex: 0 },
    );
  }

  /**
   * Current resolution stack snapshot (from root requested token to active dependency).
   */
  get path(): readonly Token<unknown>[] {
    return this.#stack;
  }

  /**
   * Validates cycle and captive-dependency invariants for `binding` and returns
   * a new immutable child {@link ResolutionContext} containing `binding`.
   *
   * @throws `CircularDependencyError` if `binding` is already active in this branch.
   * @throws `CaptiveDependencyError` if a `Singleton` ancestor attempts to resolve a `Scoped` binding.
   */
  enter(binding: BindingDefinition<unknown>): ResolutionContext {
    if (this.#bindingIds.has(binding.id)) {
      const startIndex = this.#stack.findIndex((t) => t.id === binding.token.id);
      const cycle =
        startIndex >= 0
          ? [...this.#stack.slice(startIndex), binding.token]
          : [...this.#stack, binding.token];
      throw new CircularDependencyError(cycle);
    }

    if (this.#activeSingleton !== undefined && binding.lifetime === Lifetime.Scoped) {
      const chain = [...this.#stack.slice(this.#activeSingleton.stackIndex), binding.token];
      throw new CaptiveDependencyError(
        this.#activeSingleton.token,
        Lifetime.Singleton,
        binding.token,
        Lifetime.Scoped,
        chain,
      );
    }

    const nextActiveSingleton: ActiveSingletonFrame | undefined =
      binding.lifetime === Lifetime.Singleton
        ? { token: binding.token, stackIndex: this.#stack.length }
        : this.#activeSingleton;

    const nextBindingIds = new Set<symbol>(this.#bindingIds);
    nextBindingIds.add(binding.id);

    return new ResolutionContext(
      [...this.#stack, binding.token],
      nextBindingIds,
      nextActiveSingleton,
    );
  }
}
