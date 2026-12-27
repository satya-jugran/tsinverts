import { describe, expect, it } from "vitest";
import {
  LazyAsyncDependency,
  LazyDependency,
  ManyDependency,
  OptionalDependency,
  Token,
} from "../../src/index.js";

describe("Token & DependencyDescriptors", () => {
  it("creates tokens with unique symbol identities even for identical names", () => {
    const a = Token.create<string>("Config");
    const b = Token.create<string>("Config");

    expect(a.name).toBe("Config");
    expect(a.kind).toBe("required");
    expect(a.token).toBe(a);
    expect(a.id).not.toBe(b.id);
    expect(a.toString()).toBe("Token(Config)");
    expect(Object.isFrozen(a)).toBe(true);
  });

  it("rejects empty or whitespace-only token names", () => {
    expect(() => Token.create("")).toThrow(RangeError);
    expect(() => Token.create("   ")).toThrow(RangeError);
  });

  it("wraps tokens in frozen Optional, Many, and Lazy descriptors", () => {
    const t = Token.create<number>("Count");

    const opt = Token.optional(t);
    expect(opt).toBeInstanceOf(OptionalDependency);
    expect(opt.kind).toBe("optional");
    expect(opt.token).toBe(t);
    expect(Object.isFrozen(opt)).toBe(true);

    const many = Token.many(t);
    expect(many).toBeInstanceOf(ManyDependency);
    expect(many.kind).toBe("many");
    expect(many.token).toBe(t);
    expect(Object.isFrozen(many)).toBe(true);

    const lazy = Token.lazy(t);
    expect(lazy).toBeInstanceOf(LazyDependency);
    expect(lazy.kind).toBe("lazy");
    expect(lazy.token).toBe(t);
    expect(Object.isFrozen(lazy)).toBe(true);

    const lazyAsync = Token.lazyAsync(t);
    expect(lazyAsync).toBeInstanceOf(LazyAsyncDependency);
    expect(lazyAsync.kind).toBe("lazy-async");
    expect(lazyAsync.token).toBe(t);
    expect(Object.isFrozen(lazyAsync)).toBe(true);
  });
});
