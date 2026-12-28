/**
 * Type guard checking whether `value` implements the standard synchronous
 * `Disposable` protocol (`[Symbol.dispose]()`).
 */
export function isSyncDisposable(value: unknown): value is Disposable {
  return (
    typeof Symbol.dispose === "symbol" &&
    typeof value === "object" &&
    value !== null &&
    Symbol.dispose in value &&
    typeof (value as Record<PropertyKey, unknown>)[Symbol.dispose] === "function"
  );
}

/**
 * Type guard checking whether `value` implements the standard asynchronous
 * `AsyncDisposable` protocol (`[Symbol.asyncDispose]()`).
 */
export function isAsyncDisposable(value: unknown): value is AsyncDisposable {
  return (
    typeof Symbol.asyncDispose === "symbol" &&
    typeof value === "object" &&
    value !== null &&
    Symbol.asyncDispose in value &&
    typeof (value as Record<PropertyKey, unknown>)[Symbol.asyncDispose] === "function"
  );
}

/**
 * Type guard checking whether `value` is a Promise or Promise-like thenable.
 */
export function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    "then" in value &&
    typeof (value as Record<PropertyKey, unknown>)["then"] === "function"
  );
}
