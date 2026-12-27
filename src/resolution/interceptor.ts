import type { Token } from "../core/token.js";
import type { BindingDefinition } from "../registration/binding.js";

/**
 * Read-only metadata describing a single service resolution step passed to
 * {@link ResolutionInterceptor} instances.
 */
export interface ResolutionInvocation {
  readonly token: Token<unknown>;
  readonly binding: BindingDefinition<unknown>;
  readonly path: readonly Token<unknown>[];
  readonly isAsync: boolean;
}

/**
 * Chain-of-Responsibility hook for cross-cutting concerns (logging, tracing,
 * profiling, retries, or metrics) around service resolution without touching
 * domain classes.
 */
export interface ResolutionInterceptor {
  /**
   * Intercepts a synchronous resolution (and also acts as a fallback for async
   * resolutions if `interceptAsync` is not implemented).
   */
  intercept<T>(invocation: ResolutionInvocation, next: () => T): T;

  /**
   * Optional async-specific interceptor hook.
   */
  interceptAsync?<T>(invocation: ResolutionInvocation, next: () => Promise<T>): Promise<T>;
}

/**
 * Executes a pipeline of {@link ResolutionInterceptor}s synchronously.
 * Re-entrant: interceptors may invoke `next()` multiple times (e.g. for retries)
 * and every downstream interceptor will run on each invocation.
 */
export function runSyncInterceptors<T>(
  interceptors: readonly ResolutionInterceptor[],
  invocation: ResolutionInvocation,
  terminal: () => T,
): T {
  if (interceptors.length === 0) {
    return terminal();
  }

  const dispatch = (index: number): T => {
    const current = interceptors[index];
    if (current === undefined) {
      return terminal();
    }
    return current.intercept(invocation, () => dispatch(index + 1));
  };

  return dispatch(0);
}

/**
 * Executes a pipeline of {@link ResolutionInterceptor}s asynchronously.
 * Re-entrant: interceptors may invoke `next()` multiple times (e.g. for retries)
 * and every downstream interceptor will run on each invocation.
 */
export function runAsyncInterceptors<T>(
  interceptors: readonly ResolutionInterceptor[],
  invocation: ResolutionInvocation,
  terminal: () => Promise<T>,
): Promise<T> {
  if (interceptors.length === 0) {
    return terminal();
  }

  const dispatch = (index: number): Promise<T> => {
    const current = interceptors[index];
    if (current === undefined) {
      return terminal();
    }
    if (current.interceptAsync !== undefined) {
      return current.interceptAsync(invocation, () => dispatch(index + 1));
    }
    return current.intercept(invocation, () => dispatch(index + 1));
  };

  return dispatch(0);
}
