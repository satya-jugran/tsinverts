/**
 * Service lifetime policies supported by `tsinverts`.
 *
 * Implemented as a frozen `as const` object instead of a TypeScript `enum`
 * to maintain 100% compatibility with TypeScript 7 `erasableSyntaxOnly`.
 */
export const Lifetime: {
  readonly Singleton: "singleton";
  readonly Scoped: "scoped";
  readonly Transient: "transient";
} = Object.freeze({
  /** Single shared instance owned by the root {@link Container}. */
  Singleton: "singleton",
  /** One instance per {@link Scope} (e.g. per HTTP request or unit of work). */
  Scoped: "scoped",
  /** New instance on every resolution; if disposable, owned by the resolving {@link Scope} by default. */
  Transient: "transient",
} as const);

/**
 * Union of valid service lifetime values.
 */
export type LifetimeValue = (typeof Lifetime)[keyof typeof Lifetime];
