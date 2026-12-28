import { AsyncDisposalRequiredError } from "../core/errors.js";
import type { DisposeHook } from "../core/types.js";
import { isAsyncDisposable, isPromiseLike, isSyncDisposable } from "./disposable.js";

/**
 * Single resource and optional explicit teardown callback tracked for disposal.
 */
export interface TrackedResource {
  readonly instance: unknown;
  readonly hook: DisposeHook<unknown> | undefined;
}

/**
 * Disposes a list of standalone resources synchronously in strict LIFO order.
 *
 * If an `onDispose` hook returns a Promise or an `AsyncDisposable`-only resource
 * is encountered, its async teardown is still initiated (with rejections guarded
 * against unhandled rejection crashes) and an {@link AsyncDisposalRequiredError}
 * is raised once all remaining resources have been processed.
 */
export function disposeResourcesLifoSync(
  resources: readonly TrackedResource[],
): void {
  const errors: unknown[] = [];

  for (let i = resources.length - 1; i >= 0; i -= 1) {
    const entry = resources[i];
    if (entry === undefined) {
      continue;
    }
    try {
      if (entry.hook !== undefined) {
        const result = entry.hook(entry.instance);
        if (isPromiseLike(result)) {
          // Prevent unhandled rejection crashes when an async hook rejects during sync dispose
          Promise.resolve(result).catch(() => {});
          errors.push(
            new AsyncDisposalRequiredError(
              "An onDispose hook returned a Promise during synchronous dispose(). Use disposeAsync() or `await using` instead.",
            ),
          );
        }
      } else if (isSyncDisposable(entry.instance)) {
        entry.instance[Symbol.dispose]();
      } else if (isAsyncDisposable(entry.instance)) {
        const result = entry.instance[Symbol.asyncDispose]();
        // Prevent unhandled rejection crashes when async cleanup runs during synchronous dispose
        Promise.resolve(result).catch(() => {});
        errors.push(
          new AsyncDisposalRequiredError(
            "Encountered an AsyncDisposable resource during synchronous dispose(). Use disposeResourcesLifoAsync() or `await using` instead.",
          ),
        );
      }
    } catch (error: unknown) {
      errors.push(error);
    }
  }

  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(
      errors,
      `${errors.length} errors occurred while disposing resources.`,
    );
  }
}

/**
 * Unwinds intermediate resources created during a failed synchronous resolution in
 * LIFO order without throwing (preserving the original creation error).
 *
 * Sync disposables run immediately; async disposables / async hooks are initiated
 * immediately and returned as a single settled completion promise (if any) so
 * `Scope.disposeAsync()` can await their completion deterministically.
 */
export function unwindResourcesLifoSync(
  resources: readonly TrackedResource[],
): Promise<void> | undefined {
  const pendingAsync: Promise<unknown>[] = [];

  for (let i = resources.length - 1; i >= 0; i -= 1) {
    const entry = resources[i];
    if (entry === undefined) {
      continue;
    }
    try {
      if (entry.hook !== undefined) {
        const result = entry.hook(entry.instance);
        if (isPromiseLike(result)) {
          pendingAsync.push(Promise.resolve(result).catch(() => {}));
        }
      } else if (isSyncDisposable(entry.instance)) {
        entry.instance[Symbol.dispose]();
      } else if (isAsyncDisposable(entry.instance)) {
        pendingAsync.push(Promise.resolve(entry.instance[Symbol.asyncDispose]()).catch(() => {}));
      }
    } catch {
      // Preserve original creation error while ensuring remaining resources are released
    }
  }

  if (pendingAsync.length === 0) {
    return undefined;
  }
  return Promise.all(pendingAsync).then(() => undefined);
}

/**
 * Disposes a list of standalone resources asynchronously in strict LIFO order.
 * Used to immediately clean up late-settling async resources when a scope is
 * disposed mid-flight.
 */
export async function disposeResourcesLifoAsync(
  resources: readonly TrackedResource[],
): Promise<void> {
  const errors: unknown[] = [];

  for (let i = resources.length - 1; i >= 0; i -= 1) {
    const entry = resources[i];
    if (entry === undefined) {
      continue;
    }
    try {
      if (entry.hook !== undefined) {
        await entry.hook(entry.instance);
      } else if (isAsyncDisposable(entry.instance)) {
        await entry.instance[Symbol.asyncDispose]();
      } else if (isSyncDisposable(entry.instance)) {
        entry.instance[Symbol.dispose]();
      }
    } catch (error: unknown) {
      errors.push(error);
    }
  }

  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(
      errors,
      `${errors.length} errors occurred while disposing resources.`,
    );
  }
}

/**
 * Tracks container-owned disposable instances for a {@link Scope} or {@link Container}
 * and disposes them deterministically in strict LIFO (reverse creation) order.
 */
export class DisposalTracker {
  readonly #resources: TrackedResource[] = [];
  readonly #trackedInstances: Set<unknown> = new Set();

  /**
   * Number of currently tracked disposable resources.
   */
  get size(): number {
    return this.#resources.length;
  }

  /**
   * Registers an instance for deterministic cleanup if it defines a custom
   * `onDispose` hook or implements `Symbol.dispose` / `Symbol.asyncDispose`.
   */
  track(instance: unknown, hook?: DisposeHook<unknown> | undefined): void {
    if (instance === null || instance === undefined) {
      if (hook === undefined) {
        return;
      }
    }

    const hasProtocol = isSyncDisposable(instance) || isAsyncDisposable(instance);
    if (hook === undefined && !hasProtocol) {
      return;
    }

    if (instance !== null && instance !== undefined && this.#trackedInstances.has(instance)) {
      return;
    }

    if (instance !== null && instance !== undefined) {
      this.#trackedInstances.add(instance);
    }

    this.#resources.push({ instance, hook });
  }

  /**
   * Returns `true` if any tracked resource can only be disposed asynchronously
   * (implements `Symbol.asyncDispose` without `Symbol.dispose`).
   */
  requiresAsyncDisposal(): boolean {
    for (const entry of this.#resources) {
      if (
        entry.hook === undefined &&
        isAsyncDisposable(entry.instance) &&
        !isSyncDisposable(entry.instance)
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Synchronously disposes all tracked resources in strict LIFO order.
   *
   * @throws `AsyncDisposalRequiredError` if any resource requires asynchronous disposal.
   * @throws `AggregateError` if multiple disposers fail.
   */
  dispose(): void {
    if (this.requiresAsyncDisposal()) {
      throw new AsyncDisposalRequiredError();
    }

    const entries = this.#drain();
    disposeResourcesLifoSync(entries);
  }

  /**
   * Asynchronously disposes all tracked resources in strict LIFO order.
   * All remaining disposers continue executing even if an earlier disposer throws.
   *
   * @throws `AggregateError` if multiple disposers fail.
   */
  async disposeAsync(): Promise<void> {
    const entries = this.#drain();
    await disposeResourcesLifoAsync(entries);
  }

  #drain(): TrackedResource[] {
    const entries = this.#resources.splice(0, this.#resources.length);
    this.#trackedInstances.clear();
    return entries;
  }
}
