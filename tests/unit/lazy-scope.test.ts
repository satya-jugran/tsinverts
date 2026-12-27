import { describe, expect, it } from "vitest";
import {
  ContainerBuilder,
  DisposedScopeError,
  Token,
} from "../../src/index.js";

class ServiceA {
  readonly #getB: () => ServiceB;
  readonly tag: string = "A";

  constructor(getB: () => ServiceB) {
    this.#getB = getB;
  }

  readB(): ServiceB {
    return this.#getB();
  }
}

class ServiceB {
  readonly a: ServiceA;
  readonly id: number = Math.random();

  constructor(a: ServiceA) {
    this.a = a;
  }
}

describe("Scope-Pinned Lazy<T> Dependencies", () => {
  it("breaks circular dependencies cleanly while staying pinned to the owning scope", () => {
    const AToken = Token.create<ServiceA>("ServiceA");
    const BToken = Token.create<ServiceB>("ServiceB");

    using container = new ContainerBuilder()
      .bind(AToken)
      .toClass(ServiceA, [Token.lazy(BToken)])
      .asScoped()
      .done()
      .bind(BToken)
      .toClass(ServiceB, [AToken])
      .asScoped()
      .done()
      .build();

    let leakedA: ServiceA;
    {
      using scope1 = container.createScope();
      using scope2 = container.createScope();

      const a1 = scope1.resolve(AToken);
      const a2 = scope2.resolve(AToken);

      // Lazy thunk resolves inside each service's own scope!
      const b1 = a1.readB();
      const b2 = a2.readB();
      expect(b1.a).toBe(a1);
      expect(b2.a).toBe(a2);
      expect(b1).not.toBe(b2);
      expect(a1.readB()).toBe(b1); // scoped caching preserved

      leakedA = a1;
    }

    // Invoking the lazy thunk after its owning scope is disposed throws DisposedScopeError
    expect(() => leakedA.readB()).toThrow(DisposedScopeError);
  });

  it("defers instantiation until the lazy thunk is actually invoked", () => {
    let created = false;
    const HeavyToken = Token.create<string>("Heavy");
    const ConsumerToken = Token.create<() => string>("Consumer");

    using container = new ContainerBuilder()
      .bind(HeavyToken)
      .toFactory(() => {
        created = true;
        return "heavy-value";
      })
      .asSingleton()
      .done()
      .bind(ConsumerToken)
      .toFactory((getHeavy) => getHeavy, [Token.lazy(HeavyToken)])
      .asSingleton()
      .done()
      .build();

    const getHeavy = container.resolve(ConsumerToken);
    expect(created).toBe(false);
    expect(getHeavy()).toBe("heavy-value");
    expect(created).toBe(true);
  });

  it("supports scope-pinned Token.lazyAsync() breaking async circular dependencies and throwing after disposal", async () => {
    interface AsyncA {
      readonly name: "A";
      getB(): Promise<AsyncB>;
    }
    interface AsyncB {
      readonly a: AsyncA;
      readonly id: number;
    }

    const AsyncAToken = Token.create<AsyncA>("AsyncA");
    const AsyncBToken = Token.create<AsyncB>("AsyncB");

    await using container = new ContainerBuilder()
      .bind(AsyncAToken)
      .toAsyncFactory(
        async (getB) => {
          await Promise.resolve();
          return { name: "A" as const, getB };
        },
        [Token.lazyAsync(AsyncBToken)],
      )
      .asScoped()
      .done()
      .bind(AsyncBToken)
      .toAsyncFactory(
        async (a) => {
          await Promise.resolve();
          return { a, id: Math.random() };
        },
        [AsyncAToken],
      )
      .asScoped()
      .done()
      .build();

    let leakedA: AsyncA;
    {
      await using scope1 = container.createScope();
      await using scope2 = container.createScope();

      const a1 = await scope1.resolveAsync(AsyncAToken);
      const a2 = await scope2.resolveAsync(AsyncAToken);

      const b1 = await a1.getB();
      const b2 = await a2.getB();
      expect(b1.a).toBe(a1);
      expect(b2.a).toBe(a2);
      expect(b1).not.toBe(b2);
      expect(await a1.getB()).toBe(b1);

      leakedA = a1;
    }

    await expect(leakedA.getB()).rejects.toThrow(DisposedScopeError);
  });
});
