/**
 * Base contract for all compile-time typed dependency descriptors that can be
 * passed into class constructors, tuple factories, or service decorators.
 *
 * Covariant in `T` (`out T`) so that a descriptor producing `Derived` satisfies
 * a parameter expecting `Base` or an implemented interface (Liskov Substitution).
 */
export interface DependencyDescriptor<out T> {
  readonly kind: "required" | "optional" | "many" | "lazy" | "lazy-async";
  readonly token: Token<unknown>;
  /** @internal Phantom type brand for compile-time inference. Never exists at runtime. */
  readonly __invertsValue?: () => T;
}

/**
 * Descriptor requesting an optional dependency that resolves to `T | undefined`
 * when no binding is registered for the underlying token (or when an external
 * slot was not provided in scope).
 */
export class OptionalDependency<out T> implements DependencyDescriptor<T | undefined> {
  readonly kind: "optional" = "optional";
  readonly token: Token<T>;
  declare readonly __invertsValue?: () => T | undefined;

  constructor(token: Token<T>) {
    this.token = token;
    Object.freeze(this);
  }
}

/**
 * Descriptor requesting all multi-bindings registered for a token as a readonly array.
 * Resolves to an empty array (`[]`) if no bindings are registered.
 */
export class ManyDependency<out T> implements DependencyDescriptor<readonly T[]> {
  readonly kind: "many" = "many";
  readonly token: Token<T>;
  declare readonly __invertsValue?: () => readonly T[];

  constructor(token: Token<T>) {
    this.token = token;
    Object.freeze(this);
  }
}

/**
 * Descriptor requesting a scope-pinned synchronous lazy factory `() => T`.
 *
 * Breaks circular dependencies safely for synchronous services while preserving
 * scope ownership: invoking the thunk resolves within the owning scope of the
 * dependent service and throws `DisposedScopeError` if that scope has already
 * been disposed. For async targets, use {@link LazyAsyncDependency} via
 * `Token.lazyAsync(token)`.
 */
export class LazyDependency<out T> implements DependencyDescriptor<() => T> {
  readonly kind: "lazy" = "lazy";
  readonly token: Token<T>;
  declare readonly __invertsValue?: () => () => T;

  constructor(token: Token<T>) {
    this.token = token;
    Object.freeze(this);
  }
}

/**
 * Descriptor requesting a scope-pinned asynchronous lazy factory `() => Promise<T>`.
 *
 * Breaks circular dependencies safely for asynchronous (or synchronous) services
 * while preserving scope ownership: invoking the thunk resolves asynchronously
 * within the owning scope and rejects with `DisposedScopeError` if that scope
 * has already been disposed.
 */
export class LazyAsyncDependency<out T> implements DependencyDescriptor<() => Promise<T>> {
  readonly kind: "lazy-async" = "lazy-async";
  readonly token: Token<T>;
  declare readonly __invertsValue?: () => () => Promise<T>;

  constructor(token: Token<T>) {
    this.token = token;
    Object.freeze(this);
  }
}

/**
 * Strongly typed injection token backed by a unique runtime `Symbol`.
 *
 * Works uniformly for TypeScript interfaces, abstract classes, base classes,
 * derived classes, functions, and configuration value types—with zero decorators
 * and zero runtime reflection metadata.
 *
 * @example
 * ```ts
 * export const LoggerToken = Token.create<Logger>("Logger");
 * export const PaymentGatewayToken = Token.create<PaymentGateway>("PaymentGateway");
 * ```
 */
export class Token<out T> implements DependencyDescriptor<T> {
  readonly kind: "required" = "required";
  /** Unique runtime identity of this token. */
  readonly id: symbol;
  /** Human-readable diagnostic name used in error traces and graph inspection. */
  readonly name: string;
  /** Self-reference satisfying {@link DependencyDescriptor}. */
  readonly token: Token<T>;
  declare readonly __invertsValue?: () => T;

  private constructor(name: string) {
    this.name = name;
    this.id = Symbol(name);
    this.token = this;
    Object.freeze(this);
  }

  /**
   * Creates a new unique typed token.
   *
   * Two tokens created with the same `name` still have distinct `Symbol` identities
   * and will never collide.
   *
   * @param name Human-readable name displayed in error messages and graph diagnostics.
   */
  static create<T>(name: string): Token<T> {
    if (name.trim().length === 0) {
      throw new RangeError("Token name must be a non-empty string.");
    }
    return new Token<T>(name);
  }

  /**
   * Wraps a token as an optional dependency (`T | undefined`).
   */
  static optional<T>(token: Token<T>): OptionalDependency<T> {
    return new OptionalDependency<T>(token);
  }

  /**
   * Wraps a token as a multi-binding collection dependency (`readonly T[]`).
   */
  static many<T>(token: Token<T>): ManyDependency<T> {
    return new ManyDependency<T>(token);
  }

  /**
   * Wraps a token as a scope-pinned synchronous lazy thunk (`() => T`).
   */
  static lazy<T>(token: Token<T>): LazyDependency<T> {
    return new LazyDependency<T>(token);
  }

  /**
   * Wraps a token as a scope-pinned asynchronous lazy thunk (`() => Promise<T>`).
   */
  static lazyAsync<T>(token: Token<T>): LazyAsyncDependency<T> {
    return new LazyAsyncDependency<T>(token);
  }

  /**
   * Formats this token for diagnostics and error traces.
   */
  toString(): string {
    return `Token(${this.name})`;
  }
}

/**
 * Union of concrete descriptor classes supported at runtime.
 */
export type AnyDependencyDescriptor =
  | Token<unknown>
  | OptionalDependency<unknown>
  | ManyDependency<unknown>
  | LazyDependency<unknown>
  | LazyAsyncDependency<unknown>;
