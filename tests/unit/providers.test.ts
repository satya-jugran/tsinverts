import { describe, expect, it } from "vitest";
import {
  AsyncResolutionRequiredError,
  BindingNotFoundError,
  CaptiveDependencyError,
  CircularDependencyError,
  ContainerBuilder,
  DuplicateBindingError,
  InvalidBindingError,
  Token,
} from "../../src/index.js";

class Clock {
  now(): number {
    return 12345;
  }
}

class Greeter {
  readonly prefix: string;
  readonly suffix: string | undefined;

  constructor(prefix: string, suffix?: string) {
    this.prefix = prefix;
    this.suffix = suffix;
  }

  greet(name: string): string {
    return `${this.prefix} ${name}${this.suffix ?? ""}`;
  }
}

describe("Providers & Registration", () => {
  it("supports zero-arg and multi-arg ClassProvider with optional & many descriptors", () => {
    const ClockToken = Token.create<Clock>("Clock");
    const PrefixToken = Token.create<string>("Prefix");
    const SuffixToken = Token.create<string>("Suffix");
    const GreeterToken = Token.create<Greeter>("Greeter");

    using container = new ContainerBuilder()
      .bind(ClockToken)
      .toClass(Clock)
      .asSingleton()
      .done()
      .bind(PrefixToken)
      .toValue("Hello")
      .done()
      .bind(GreeterToken)
      .toClass(Greeter, [PrefixToken, Token.optional(SuffixToken)])
      .asTransient()
      .done()
      .build();

    expect(container.resolve(ClockToken).now()).toBe(12345);
    expect(container.resolve(GreeterToken).greet("World")).toBe("Hello World");
    expect(container.resolveOptional(SuffixToken)).toBeUndefined();
    expect(container.has(ClockToken)).toBe(true);
    expect(container.has(SuffixToken)).toBe(false);
  });

  it("supports tuple-inferred sync & async FactoryProviders and enforces async resolution", async () => {
    const HostToken = Token.create<string>("Host");
    const PortToken = Token.create<number>("Port");
    const UrlToken = Token.create<string>("Url");
    const AsyncClientToken = Token.create<{ readonly endpoint: string }>("AsyncClient");
    const ZeroArgToken = Token.create<number>("ZeroArg");

    await using container = new ContainerBuilder()
      .bind(HostToken)
      .toValue("localhost")
      .done()
      .bind(PortToken)
      .toValue(8080)
      .done()
      .bind(ZeroArgToken)
      .toFactory(() => 42)
      .done()
      .bind(UrlToken)
      .toFactory((host, port) => `https://${host}:${port}`, [HostToken, PortToken])
      .asSingleton()
      .done()
      .bind(AsyncClientToken)
      .toAsyncFactory(
        async (url) => {
          await Promise.resolve();
          return { endpoint: url };
        },
        [UrlToken],
      )
      .asSingleton()
      .done()
      .build();

    expect(container.resolve(ZeroArgToken)).toBe(42);
    expect(container.resolve(UrlToken)).toBe("https://localhost:8080");
    expect(() => container.resolve(AsyncClientToken)).toThrow(AsyncResolutionRequiredError);

    const client = await container.resolveAsync(AsyncClientToken);
    expect(client.endpoint).toBe("https://localhost:8080");
  });

  it("supports DynamicFactoryProvider (sync & async)", async () => {
    const BaseToken = Token.create<number>("Base");
    const SyncDynToken = Token.create<number>("SyncDyn");
    const AsyncDynToken = Token.create<number>("AsyncDyn");

    await using container = new ContainerBuilder()
      .bind(BaseToken)
      .toValue(10)
      .done()
      .bind(SyncDynToken)
      .toDynamicFactory((r) => r.resolve(BaseToken) * 2)
      .done()
      .bind(AsyncDynToken)
      .toAsyncDynamicFactory(async (r) => (await r.resolveAsync(BaseToken)) * 3)
      .done()
      .build();

    expect(container.resolve(SyncDynToken)).toBe(20);
    expect(() => container.resolve(AsyncDynToken)).toThrow(AsyncResolutionRequiredError);
    expect(await container.resolveAsync(AsyncDynToken)).toBe(30);
    expect(await container.resolveOptionalAsync(SyncDynToken)).toBe(20);
    expect(await container.resolveOptionalAsync(Token.create<number>("Missing"))).toBeUndefined();
  });

  it("supports covariant AliasProvider sharing a single concrete instance", () => {
    interface ILogger {
      log(msg: string): string;
    }
    abstract class BaseLogger implements ILogger {
      abstract log(msg: string): string;
    }
    class ConsoleLogger extends BaseLogger {
      readonly id: number = Math.random();
      override log(msg: string): string {
        return `console:${msg}`;
      }
    }

    const ConcreteToken = Token.create<ConsoleLogger>("ConsoleLogger");
    const BaseToken = Token.create<BaseLogger>("BaseLogger");
    const IfaceToken = Token.create<ILogger>("ILogger");

    using container = new ContainerBuilder()
      .bind(ConcreteToken)
      .toClass(ConsoleLogger)
      .asSingleton()
      .done()
      .bind(BaseToken)
      .toAlias(ConcreteToken)
      .done()
      .bind(IfaceToken)
      .toAlias(BaseToken)
      .done()
      .build();

    const concrete = container.resolve(ConcreteToken);
    const base = container.resolve(BaseToken);
    const iface = container.resolve(IfaceToken);

    expect(base).toBe(concrete);
    expect(iface).toBe(concrete);
    expect(iface.log("hi")).toBe("console:hi");
  });

  it("supports async resolution across ClassProvider, AliasProvider, optional, many, and lazy descriptors", async () => {
    class AsyncConsumer {
      readonly dep: string;
      readonly maybeMissing: string | undefined;
      readonly items: readonly string[];
      readonly getSync: () => string;

      constructor(
        dep: string,
        maybeMissing: string | undefined,
        items: readonly string[],
        getSync: () => string,
      ) {
        this.dep = dep;
        this.maybeMissing = maybeMissing;
        this.items = items;
        this.getSync = getSync;
      }
    }

    const AsyncDep = Token.create<string>("AsyncDep");
    const AliasAsyncDep = Token.create<string>("AliasAsyncDep");
    const OptMissing = Token.create<string>("OptMissing");
    const ItemToken = Token.create<string>("Item");
    const SyncToken = Token.create<string>("Sync");
    const ConsumerToken = Token.create<AsyncConsumer>("AsyncConsumer");

    await using container = new ContainerBuilder()
      .bind(AsyncDep)
      .toAsyncFactory(async () => {
        await Promise.resolve();
        return "async-ok";
      })
      .asSingleton()
      .done()
      .bind(AliasAsyncDep)
      .toAlias(AsyncDep)
      .done()
      .bindMany(ItemToken)
      .toAsyncFactory(async () => "item-1")
      .asSingleton()
      .done()
      .bind(SyncToken)
      .toValue("sync-ok")
      .done()
      .bind(ConsumerToken)
      .toClass(AsyncConsumer, [
        AliasAsyncDep,
        Token.optional(OptMissing),
        Token.many(ItemToken),
        Token.lazy(SyncToken),
      ])
      .asScoped()
      .done()
      .build();

    await using scope = container.createScope();
    expect(() => scope.resolve(ConsumerToken)).toThrow(AsyncResolutionRequiredError);

    const consumer = await scope.resolveAsync(ConsumerToken);
    expect(consumer.dep).toBe("async-ok");
    expect(consumer.maybeMissing).toBeUndefined();
    expect(consumer.items).toEqual(["item-1"]);
    expect(consumer.getSync()).toBe("sync-ok");
  });

  it("handles concurrent Promise.all inside toAsyncDynamicFactory without false cycle or captive errors", async () => {
    let dbCount = 0;
    const SharedDb = Token.create<{ readonly id: number }>("SharedDb");
    const ServiceA = Token.create<{ readonly db: { readonly id: number } }>("ServiceA");
    const ServiceB = Token.create<{ readonly db: { readonly id: number } }>("ServiceB");
    const DiamondRoot = Token.create<{ readonly aDb: number; readonly bDb: number }>("DiamondRoot");

    const SlowSingleton = Token.create<string>("SlowSingleton");
    const FastScoped = Token.create<string>("FastScoped");
    const SiblingRoot = Token.create<readonly [string, string]>("SiblingRoot");

    const RealCycleA = Token.create<string>("RealCycleA");
    const RealCycleB = Token.create<string>("RealCycleB");
    const RealCaptive = Token.create<string>("RealCaptive");

    await using container = new ContainerBuilder()
      .bind(SharedDb)
      .toAsyncFactory(async () => {
        await new Promise((r) => setTimeout(r, 15));
        return { id: ++dbCount };
      })
      .asScoped()
      .done()
      .bind(ServiceA)
      .toAsyncFactory(async (db) => ({ db }), [SharedDb])
      .asScoped()
      .done()
      .bind(ServiceB)
      .toAsyncFactory(async (db) => ({ db }), [SharedDb])
      .asScoped()
      .done()
      .bind(DiamondRoot)
      .toAsyncDynamicFactory(async (r) => {
        const [a, b] = await Promise.all([r.resolveAsync(ServiceA), r.resolveAsync(ServiceB)]);
        return { aDb: a.db.id, bDb: b.db.id };
      })
      .asScoped()
      .done()
      .bind(SlowSingleton)
      .toAsyncFactory(async () => {
        await new Promise((r) => setTimeout(r, 15));
        return "slow-singleton";
      })
      .asSingleton()
      .done()
      .bind(FastScoped)
      .toFactory(() => "fast-scoped")
      .asScoped()
      .done()
      .bind(SiblingRoot)
      .toAsyncDynamicFactory(async (r) => {
        const [s, sc] = await Promise.all([
          r.resolveAsync(SlowSingleton),
          r.resolveAsync(FastScoped),
        ]);
        return [s, sc] as const;
      })
      .asScoped()
      .done()
      .bind(RealCycleA)
      .toAsyncDynamicFactory(async (r) => await r.resolveAsync(RealCycleB))
      .done()
      .bind(RealCycleB)
      .toAsyncDynamicFactory(async (r) => await r.resolveAsync(RealCycleA))
      .done()
      .bind(RealCaptive)
      .toAsyncDynamicFactory(async (r) => await r.resolveAsync(FastScoped))
      .asSingleton()
      .done()
      .build();

    await using scope = container.createScope();
    // Diamond async graph deduplicates cleanly without false CircularDependencyError
    const diamond = await scope.resolveAsync(DiamondRoot);
    expect(diamond).toEqual({ aDb: 1, bDb: 1 });
    expect(dbCount).toBe(1);

    // Concurrent sibling Singleton + Scoped succeeds without false CaptiveDependencyError
    const siblings = await scope.resolveAsync(SiblingRoot);
    expect(siblings).toEqual(["slow-singleton", "fast-scoped"]);

    // Genuine async cycle and genuine async captive dependency are still caught!
    await expect(scope.resolveAsync(RealCycleA)).rejects.toThrow(CircularDependencyError);
    await expect(scope.resolveAsync(RealCaptive)).rejects.toThrow(CaptiveDependencyError);
  });

  it("supports multi-bindings via bindMany(), Token.many(), resolveMany(), and empty defaults", async () => {
    const PluginToken = Token.create<string>("Plugin");
    const EmptyToken = Token.create<string>("Empty");
    const HostToken = Token.create<readonly string[]>("Host");

    await using container = new ContainerBuilder()
      .bindMany(PluginToken)
      .toValue("alpha")
      .done()
      .bindMany(PluginToken)
      .toFactory(() => "beta")
      .asSingleton()
      .done()
      .bind(HostToken)
      .toFactory((plugins) => plugins, [Token.many(PluginToken)])
      .done()
      .build();

    expect(container.resolveMany(PluginToken)).toEqual(["alpha", "beta"]);
    expect(await container.resolveManyAsync(PluginToken)).toEqual(["alpha", "beta"]);
    expect(container.resolve(HostToken)).toEqual(["alpha", "beta"]);
    expect(container.resolveMany(EmptyToken)).toEqual([]);
    expect(await container.resolveManyAsync(EmptyToken)).toEqual([]);
  });

  it("rejects duplicate bindings, mixing bind/bindMany, incomplete bindings, and unbound resolution", () => {
    const A = Token.create<string>("A");
    const B = Token.create<string>("B");

    const builder = new ContainerBuilder();
    builder.bind(A).toValue("one");
    expect(() => builder.bind(A)).toThrow(DuplicateBindingError);
    expect(() => builder.bindMany(A)).toThrow(InvalidBindingError);
    expect(() => builder.bindExternal(A)).toThrow(DuplicateBindingError);

    builder.bindMany(B).toValue("m1");
    expect(() => builder.bind(B)).toThrow(InvalidBindingError);

    const incomplete = new ContainerBuilder();
    incomplete.bind(A);
    expect(() => incomplete.build()).toThrow(InvalidBindingError);

    using empty = new ContainerBuilder().build();
    expect(() => empty.resolve(A)).toThrow(BindingNotFoundError);
  });
});
