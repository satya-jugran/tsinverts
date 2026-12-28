import {
  AsyncResolutionRequiredError,
  BindingNotFoundError,
  CaptiveDependencyError,
  CircularDependencyError,
  type DiError,
} from "../core/errors.js";
import { Lifetime } from "../core/lifetime.js";
import type { Token } from "../core/token.js";
import type { BindingDefinition } from "../registration/binding.js";
import { ScopeFactoryToken } from "../resolution/scope-factory.js";

/**
 * Result produced by {@link DependencyGraphValidator.validate} and
 * {@link ContainerBuilder.validate}.
 */
export interface ValidationReport {
  readonly valid: boolean;
  readonly issues: readonly DiError[];
  readonly asyncTokenIds: ReadonlySet<symbol>;
}

/**
 * Performs static startup analysis on a compiled dependency graph:
 * - Missing required bindings (including decorator, `lazy`, and `lazy-async` dependencies)
 * - Circular dependency chains (reporting full cycle paths; `Token.lazy` / `Token.lazyAsync` break cycles)
 * - Captive dependencies (`Singleton` depending on `Scoped` directly, transitively across all
 *   `bindMany()` bindings, through aliases/decorators/external slots, or via `Token.lazy` / `Token.lazyAsync`)
 * - Transitive async dependency propagation & rejecting synchronous `Token.lazy(...)` over async targets
 */
export class DependencyGraphValidator {
  /**
   * Validates all bindings in `bindingsByToken` and returns a {@link ValidationReport}.
   */
  validate(
    bindingsByToken: ReadonlyMap<symbol, readonly BindingDefinition<unknown>[]>,
  ): ValidationReport {
    const issues: DiError[] = [];

    this.#checkMissingBindings(bindingsByToken, issues);
    this.#checkCycles(bindingsByToken, issues);
    this.#checkCaptiveDependencies(bindingsByToken, issues);
    const asyncTokenIds = this.#computeAsyncTokens(bindingsByToken);
    this.#checkSyncLazyOverAsync(bindingsByToken, asyncTokenIds, issues);

    return Object.freeze({
      valid: issues.length === 0,
      issues: Object.freeze(issues),
      asyncTokenIds,
    });
  }

  #checkMissingBindings(
    bindingsByToken: ReadonlyMap<symbol, readonly BindingDefinition<unknown>[]>,
    issues: DiError[],
  ): void {
    const reported = new Set<string>();

    for (const list of bindingsByToken.values()) {
      for (const binding of list) {
        for (const dep of binding.provider.dependencies) {
          if (dep.kind === "optional" || dep.kind === "many") {
            continue;
          }
          if (dep.token.id === ScopeFactoryToken.id) {
            continue;
          }
          if (!bindingsByToken.has(dep.token.id)) {
            const key = `${String(binding.token.id)}->${String(dep.token.id)}`;
            if (!reported.has(key)) {
              reported.add(key);
              issues.push(new BindingNotFoundError(dep.token, [binding.token]));
            }
          }
        }
      }
    }
  }

  #checkCycles(
    bindingsByToken: ReadonlyMap<symbol, readonly BindingDefinition<unknown>[]>,
    issues: DiError[],
  ): void {
    // 0 = unvisited, 1 = visiting, 2 = visited
    const state = new Map<symbol, 0 | 1 | 2>();
    const path: Token<unknown>[] = [];
    const seenCycles = new Set<string>();

    const visit = (tokenId: symbol): void => {
      const bindings = bindingsByToken.get(tokenId);
      if (bindings === undefined || bindings.length === 0) {
        return;
      }

      const first = bindings[0];
      if (first === undefined) {
        return;
      }

      state.set(tokenId, 1);
      path.push(first.token);

      for (const binding of bindings) {
        for (const dep of binding.provider.dependencies) {
          // Lazy and lazy-async dependencies intentionally break cycles
          if (dep.kind === "lazy" || dep.kind === "lazy-async") {
            continue;
          }
          const targetId = dep.token.id;
          if (!bindingsByToken.has(targetId)) {
            continue;
          }

          const targetState = state.get(targetId) ?? 0;
          if (targetState === 1) {
            const startIdx = path.findIndex((t) => t.id === targetId);
            const cycle =
              startIdx >= 0 ? [...path.slice(startIdx), dep.token] : [...path, dep.token];
            const signature = cycle.map((t) => t.name).join("->");
            if (!seenCycles.has(signature)) {
              seenCycles.add(signature);
              issues.push(new CircularDependencyError(cycle));
            }
          } else if (targetState === 0) {
            visit(targetId);
          }
        }
      }

      path.pop();
      state.set(tokenId, 2);
    };

    for (const tokenId of bindingsByToken.keys()) {
      if ((state.get(tokenId) ?? 0) === 0) {
        visit(tokenId);
      }
    }
  }

  #checkCaptiveDependencies(
    bindingsByToken: ReadonlyMap<symbol, readonly BindingDefinition<unknown>[]>,
    issues: DiError[],
  ): void {
    const reported = new Set<string>();

    for (const list of bindingsByToken.values()) {
      for (const rootBinding of list) {
        if (rootBinding.lifetime !== Lifetime.Singleton) {
          continue;
        }

        // Key visited strictly by BindingDefinition.id so all sibling bindMany() entries are traversed
        const visitedBindings = new Set<symbol>([rootBinding.id]);
        const walk = (
          current: BindingDefinition<unknown>,
          chain: readonly Token<unknown>[],
        ): void => {
          for (const dep of current.provider.dependencies) {
            const targetBindings = bindingsByToken.get(dep.token.id);
            if (targetBindings === undefined) {
              continue;
            }

            for (const target of targetBindings) {
              const nextChain = [...chain, target.token];

              if (target.lifetime === Lifetime.Scoped) {
                const key = `${String(rootBinding.id)}->${String(target.id)}`;
                if (!reported.has(key)) {
                  reported.add(key);
                  issues.push(
                    new CaptiveDependencyError(
                      rootBinding.token,
                      Lifetime.Singleton,
                      target.token,
                      Lifetime.Scoped,
                      nextChain,
                    ),
                  );
                }
                continue;
              }

              // Singletons are safe boundaries (checked independently as roots),
              // while Transients (and Aliases) can transitively capture Scoped services.
              if (target.lifetime !== Lifetime.Singleton && !visitedBindings.has(target.id)) {
                visitedBindings.add(target.id);
                walk(target, nextChain);
              }
            }
          }
        };

        walk(rootBinding, [rootBinding.token]);
      }
    }
  }

  #computeAsyncTokens(
    bindingsByToken: ReadonlyMap<symbol, readonly BindingDefinition<unknown>[]>,
  ): ReadonlySet<symbol> {
    const asyncIds = new Set<symbol>();

    for (const [tokenId, list] of bindingsByToken.entries()) {
      for (const binding of list) {
        if (binding.provider.isAsync) {
          asyncIds.add(tokenId);
        }
      }
    }

    let changed = true;
    while (changed) {
      changed = false;
      for (const [tokenId, list] of bindingsByToken.entries()) {
        if (asyncIds.has(tokenId)) {
          continue;
        }
        for (const binding of list) {
          for (const dep of binding.provider.dependencies) {
            if (dep.kind === "lazy" || dep.kind === "lazy-async") {
              continue;
            }
            if (asyncIds.has(dep.token.id)) {
              asyncIds.add(tokenId);
              changed = true;
              break;
            }
          }
          if (asyncIds.has(tokenId)) {
            break;
          }
        }
      }
    }

    return asyncIds;
  }

  #checkSyncLazyOverAsync(
    bindingsByToken: ReadonlyMap<symbol, readonly BindingDefinition<unknown>[]>,
    asyncTokenIds: ReadonlySet<symbol>,
    issues: DiError[],
  ): void {
    const reported = new Set<string>();

    for (const list of bindingsByToken.values()) {
      for (const binding of list) {
        for (const dep of binding.provider.dependencies) {
          if (dep.kind === "lazy" && asyncTokenIds.has(dep.token.id)) {
            const key = `${String(binding.id)}->${String(dep.token.id)}`;
            if (!reported.has(key)) {
              reported.add(key);
              issues.push(
                new AsyncResolutionRequiredError(
                  dep.token,
                  `Cannot inject synchronous Token.lazy(${dep.token.name}) into ${binding.token.toString()} because ${dep.token.toString()} is asynchronous. Use Token.lazyAsync(${dep.token.name}) instead.`,
                ),
              );
            }
          }
        }
      }
    }
  }
}
