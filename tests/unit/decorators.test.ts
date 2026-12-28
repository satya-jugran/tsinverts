import { describe, expect, it } from "vitest";
import {
  AsyncResolutionRequiredError,
  BindingNotFoundError,
  ContainerBuilder,
  Token,
} from "../../src/index.js";

interface Greeter {
  greet(name: string): string;
}

class BasicGreeter implements Greeter, Disposable {
  readonly log: string[];
  constructor(log: string[]) {
    this.log = log;
  }
  greet(name: string): string {
    return `hello ${name}`;
  }
  [Symbol.dispose](): void {
    this.log.push("dispose:basic");
  }
}

class ExclaimingGreeter implements Greeter, Disposable {
  readonly #inner: Greeter;
  readonly #log: string[];
  constructor(inner: Greeter, log: string[]) {
    this.#inner = inner;
    this.#log = log;
  }
  greet(name: string): string {
    return `${this.#inner.greet(name)}!`;
  }
  [Symbol.dispose](): void {
    this.#log.push("dispose:exclaim");
  }
}

class UppercaseGreeter implements Greeter {
  readonly #inner: Greeter;
  constructor(inner: Greeter) {
    this.#inner = inner;
  }
  greet(name: string): string {
    return this.#inner.greet(name).toUpperCase();
  }
}

describe("Per-Token OOP Service Decoration", () => {
  it("stacks class and factory decorators in registration order, independent of bind() order, and disposes LIFO", () => {
    const events: string[] = [];
    const LogToken = Token.create<string[]>("Log");
    const GreeterToken = Token.create<Greeter>("Greeter");

    const container = new ContainerBuilder()
      // Decorate registered BEFORE bind() — must still work!
      .decorate(GreeterToken, ExclaimingGreeter, [LogToken])
      .decorate(GreeterToken, UppercaseGreeter)
      .decorateFactory(GreeterToken, (inner) => ({
        greet: (n: string) => `[${inner.greet(n)}]`,
      }))
      .bind(LogToken)
      .toValue(events)
      .done()
      .bind(GreeterToken)
      .toClass(BasicGreeter, [LogToken])
      .asScoped()
      .done()
      .build();

    {
      using scope = container.createScope();
      const greeter = scope.resolve(GreeterToken);
      expect(greeter.greet("inverts")).toBe("[HELLO INVERTS!]");
    }

    // Outer decorator disposed before inner instance
    expect(events).toEqual(["dispose:exclaim", "dispose:basic"]);
    container.dispose();
  });

  it("supports decorateAsyncFactory and enforces async resolution", async () => {
    const GreeterToken = Token.create<Greeter>("Greeter");
    const PrefixToken = Token.create<string>("Prefix");

    await using container = new ContainerBuilder()
      .bind(PrefixToken)
      .toValue("ASYNC")
      .done()
      .bind(GreeterToken)
      .toValue({ greet: (n) => n })
      .done()
      .decorateAsyncFactory(
        GreeterToken,
        async (inner, prefix) => {
          await Promise.resolve();
          return { greet: (n) => `${prefix}:${inner.greet(n)}` };
        },
        [PrefixToken],
      )
      .build();

    expect(() => container.resolve(GreeterToken)).toThrow(AsyncResolutionRequiredError);
    const resolved = await container.resolveAsync(GreeterToken);
    expect(resolved.greet("ok")).toBe("ASYNC:ok");
  });

  it("throws BindingNotFoundError when decorating an unregistered token", () => {
    const Missing = Token.create<Greeter>("Missing");
    const builder = new ContainerBuilder().decorate(Missing, UppercaseGreeter);
    expect(() => builder.build()).toThrow(BindingNotFoundError);
  });

  it("preserves ownedByContainer(false), toValue(), bindExternal ownership, child inheritance, and custom onDispose hooks", async () => {
    const events: string[] = [];

    class DisposableItem implements Disposable {
      readonly label: string;
      constructor(label: string) {
        this.label = label;
      }
      [Symbol.dispose](): void {
        events.push(`symbol-dispose:${this.label}`);
      }
    }

    class DisposableWrapper extends DisposableItem {
      readonly inner: DisposableItem;
      constructor(inner: DisposableItem) {
        super(`wrap(${inner.label})`);
        this.inner = inner;
      }
    }

    const UnownedExt = Token.create<DisposableItem>("UnownedExt");
    const OwnedExt = Token.create<DisposableItem>("OwnedExt");
    const UnownedTransient = Token.create<DisposableItem>("UnownedTransient");
    const ValueToken = Token.create<DisposableItem>("ValueToken");
    const PassThroughHooked = Token.create<DisposableItem>("PassThroughHooked");

    const rawValue = new DisposableItem("const-val");
    const rawUnownedExt = new DisposableItem("raw-unowned-ext");
    const rawUnusedExt = new DisposableItem("raw-unused-ext");
    const rawOwnedExt = new DisposableItem("raw-owned-ext");
    const rawShadowExt = new DisposableItem("raw-shadow-ext");

    const container = new ContainerBuilder()
      .bindExternal(UnownedExt)
      .asScoped()
      .done()
      .decorate(UnownedExt, DisposableWrapper)
      .bindExternal(OwnedExt)
      .asScoped()
      .onDispose((item) => {
        events.push(`ext-hook:${item.label}`);
      })
      .done()
      .decorate(OwnedExt, DisposableWrapper)
      .bind(UnownedTransient)
      .toFactory(() => new DisposableItem("unowned-transient"))
      .asTransient()
      .ownedByContainer(false)
      .done()
      .decorate(UnownedTransient, DisposableWrapper)
      .bind(ValueToken)
      .toValue(rawValue)
      .done()
      .decorateFactory(ValueToken, (x) => x)
      .bind(PassThroughHooked)
      .toFactory(() => new DisposableItem("hooked"))
      .asScoped()
      .onDispose((item) => {
        events.push(`custom-hook:${item.label}`);
      })
      .done()
      .decorateFactory(PassThroughHooked, (x) => x)
      .build();

    // Unresolved unowned external value must NOT be disposed on scope close
    {
      using sUnused = container.createScope((s) => s.provide(UnownedExt, rawUnusedExt));
      expect(sUnused.has(UnownedExt)).toBe(true);
    }
    expect(events).toEqual([]);

    // Resolved decorated bindings
    {
      using parent = container.createScope((s) => {
        s.provide(UnownedExt, rawUnownedExt);
        s.provide(OwnedExt, rawOwnedExt);
      });

      const parentOwned = parent.resolve(OwnedExt);
      parent.resolve(UnownedExt);
      parent.resolve(UnownedTransient);
      parent.resolve(ValueToken);
      parent.resolve(PassThroughHooked);

      // Confirmed v1.1.0 strict per-scope rule: child scope inherits parent's raw external
      // value and caches/disposes its own decorated wrapper (preventing cross-scope leaks
      // through Scoped or dynamic-factory decorator deps), while parent still owns rawOwnedExt.
      using child = parent.createScope();
      const childOwned = child.resolve(OwnedExt);
      expect(childOwned).not.toBe(parentOwned);
      expect(childOwned).toBeInstanceOf(DisposableWrapper);
      expect(childOwned.label).toBe("wrap(raw-owned-ext)");
      expect(child.resolve(OwnedExt)).toBe(childOwned);

      // Shadowing child gets its own decorated wrapper around the shadow value
      using shadow = parent.createScope((s) => s.provide(OwnedExt, rawShadowExt));
      const shadowOwned = shadow.resolve(OwnedExt);
      expect(shadowOwned).not.toBe(parentOwned);
      expect(shadowOwned.label).toBe("wrap(raw-shadow-ext)");
    }

    await container.disposeAsync();

    // 1. Shadow child disposes its wrapper + its ext-hook once
    // 2. Inheriting child disposes ONLY its own wrapper (NOT rawOwnedExt!)
    // 3. Parent disposes:
    //    - custom-hook:hooked (NOT dropped in favor of symbol-dispose:hooked!)
    //    - wrap(unowned-transient) (caller's unowned-transient NOT disposed!)
    //    - wrap(raw-unowned-ext) (caller's raw-unowned-ext NOT disposed!)
    //    - wrap(raw-owned-ext) then ext-hook:raw-owned-ext ONCE!
    // 4. rawValue (toValue) NOT disposed!
    expect(events).toEqual([
      "symbol-dispose:wrap(raw-shadow-ext)",
      "ext-hook:raw-shadow-ext",
      "symbol-dispose:wrap(raw-owned-ext)",
      "custom-hook:hooked",
      "symbol-dispose:wrap(unowned-transient)",
      "symbol-dispose:wrap(raw-unowned-ext)",
      "symbol-dispose:wrap(raw-owned-ext)",
      "ext-hook:raw-owned-ext",
    ]);
  });
});
