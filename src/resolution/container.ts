import { Lifetime } from "../core/lifetime.js";
import type { ContainerGraphSnapshot } from "../core/types.js";
import { ContainerInspector } from "../diagnostics/inspector.js";
import type { BindingRegistry } from "../registration/binding-registry.js";
import type { ResolutionInterceptor } from "../resolution/interceptor.js";
import { Scope } from "../resolution/scope.js";

/**
 * Immutable root Dependency Injection container extending {@link Scope}.
 *
 * Owns all `Singleton` instances, creates isolated child {@link Scope}s,
 * supports eager async singleton warm-up via {@link initializeAsync}, and
 * exposes dependency graph introspection via {@link inspect}.
 */
export class Container extends Scope {
  constructor(
    registry: BindingRegistry,
    interceptors: readonly ResolutionInterceptor[],
    rootExternalValues: ReadonlyMap<symbol, unknown> = new Map(),
    allowScopedOnRoot: boolean = false,
  ) {
    super(registry, interceptors, undefined, rootExternalValues, allowScopedOnRoot);
  }

  /**
   * Eagerly resolves all non-external `Singleton` bindings asynchronously.
   *
   * Resolves each `Singleton` binding individually (even inside mixed-lifetime
   * `bindMany()` tokens) without touching `Scoped` or `Transient` siblings.
   *
   * @throws `DisposedScopeError` if this container has already been disposed.
   */
  async initializeAsync(): Promise<void> {
    this.assertNotDisposed("initialize");

    const initializedBindingIds = new Set<symbol>();

    for (const binding of this.registry.getAllBindings()) {
      if (binding.lifetime !== Lifetime.Singleton) {
        continue;
      }
      if (binding.isExternal) {
        continue;
      }
      // Undecorated aliases delegate to their target binding, which is initialized directly
      if (binding.provider.kind === "alias" && binding.decoratorCount === 0) {
        continue;
      }
      if (initializedBindingIds.has(binding.id)) {
        continue;
      }
      initializedBindingIds.add(binding.id);
      await this.resolveSingleBindingAsync(binding);
    }
  }

  /**
   * Returns an immutable diagnostic snapshot of the compiled dependency graph,
   * including a `toMermaid()` diagram generator.
   */
  inspect(): ContainerGraphSnapshot {
    return ContainerInspector.inspect(this.registry);
  }
}
