import { describe, expect, it } from "vitest";
import { ContainerBuilder, DisposedScopeError, Lifetime, Token } from "../../src/index.js";

describe("Lifetimes & Async Deduplication", () => {
  it("enforces Singleton, Scoped, and Transient instance semantics across scopes", () => {
    let singletonCount = 0;
    let scopedCount = 0;
    let transientCount = 0;

    const SingletonToken = Token.create<{ readonly id: number }>("Singleton");
    const ScopedToken = Token.create<{ readonly id: number }>("Scoped");
    const TransientToken = Token.create<{ readonly id: number }>("Transient");

    using container = new ContainerBuilder()
      .bind(SingletonToken)
      .toFactory(() => ({ id: ++singletonCount }))
      .inLifetime(Lifetime.Singleton)
      .done()
      .bind(ScopedToken)
      .toFactory(() => ({ id: ++scopedCount }))
      .inLifetime(Lifetime.Scoped)
      .done()
      .bind(TransientToken)
      .toFactory(() => ({ id: ++transientCount }))
      .inLifetime(Lifetime.Transient)
      .done()
      .build();

    using scope1 = container.createScope();
    using scope2 = container.createScope();

    expect(scope1.resolve(SingletonToken)).toBe(scope2.resolve(SingletonToken));
    expect(scope1.resolve(SingletonToken)).toBe(container.resolve(SingletonToken));
    expect(singletonCount).toBe(1);

    expect(scope1.resolve(ScopedToken)).toBe(scope1.resolve(ScopedToken));
    expect(scope1.resolve(ScopedToken)).not.toBe(scope2.resolve(ScopedToken));
    expect(scopedCount).toBe(2);

    expect(scope1.resolve(TransientToken)).not.toBe(scope1.resolve(TransientToken));
    expect(transientCount).toBe(2);
  });

  it("deduplicates concurrent async singleton & scoped creations and evicts failed promises", async () => {
    let singletonAttempts = 0;
    let scopedAttempts = 0;
    let shouldFail = true;

    const AsyncSingleton = Token.create<{ readonly attempt: number }>("AsyncSingleton");
    const AsyncScoped = Token.create<{ readonly attempt: number }>("AsyncScoped");
    const FlakySingleton = Token.create<string>("FlakySingleton");

    await using container = new ContainerBuilder()
      .bind(AsyncSingleton)
      .toAsyncFactory(async () => {
        const attempt = ++singletonAttempts;
        await new Promise((r) => setTimeout(r, 15));
        return { attempt };
      })
      .asSingleton()
      .done()
      .bind(AsyncScoped)
      .toAsyncFactory(async () => {
        const attempt = ++scopedAttempts;
        await new Promise((r) => setTimeout(r, 15));
        return { attempt };
      })
      .asScoped()
      .done()
      .bind(FlakySingleton)
      .toAsyncFactory(async () => {
        await Promise.resolve();
        if (shouldFail) {
          shouldFail = false;
          throw new Error("transient init failure");
        }
        return "recovered";
      })
      .asSingleton()
      .done()
      .build();

    await using s1 = container.createScope();
    await using s2 = container.createScope();

    // Concurrent singleton resolutions share one promise
    const [a1, a2, a3] = await Promise.all([
      s1.resolveAsync(AsyncSingleton),
      s2.resolveAsync(AsyncSingleton),
      container.resolveAsync(AsyncSingleton),
    ]);
    expect(a1).toBe(a2);
    expect(a2).toBe(a3);
    expect(singletonAttempts).toBe(1);

    // Concurrent scoped resolutions deduplicate per scope, isolated between scopes
    const [b1, b2, c1] = await Promise.all([
      s1.resolveAsync(AsyncScoped),
      s1.resolveAsync(AsyncScoped),
      s2.resolveAsync(AsyncScoped),
    ]);
    expect(b1).toBe(b2);
    expect(b1).not.toBe(c1);
    expect(scopedAttempts).toBe(2);

    // Failed async initialization is evicted so a subsequent retry succeeds
    await expect(container.resolveAsync(FlakySingleton)).rejects.toThrow("transient init failure");
    await expect(container.resolveAsync(FlakySingleton)).resolves.toBe("recovered");
  });

  it("eagerly warms up non-external singletons via Container.initializeAsync()", async () => {
    const initialized: string[] = [];
    const DbToken = Token.create<string>("Db");
    const CacheToken = Token.create<string>("Cache");
    const ScopedToken = Token.create<string>("Scoped");
    const ExternalToken = Token.create<string>("External");
    const PluginToken = Token.create<string>("Plugin");

    await using container = new ContainerBuilder()
      .bind(DbToken)
      .toAsyncFactory(async () => {
        await Promise.resolve();
        initialized.push("db");
        return "db-ready";
      })
      .asSingleton()
      .done()
      .bind(CacheToken)
      .toFactory(() => {
        initialized.push("cache");
        return "cache-ready";
      })
      .asSingleton()
      .done()
      .bindMany(PluginToken)
      .toFactory(() => {
        initialized.push("plugin-1");
        return "p1";
      })
      .asSingleton()
      .done()
      .bind(ScopedToken)
      .toFactory(() => {
        initialized.push("scoped");
        return "s";
      })
      .asScoped()
      .done()
      .bindExternal(ExternalToken)
      .asSingleton()
      .done()
      .build();

    expect(initialized).toEqual([]);
    await container.initializeAsync();
    expect(initialized).toEqual(["db", "cache", "plugin-1"]);
  });

  it("initializes only Singleton entries in mixed-lifetime bindMany() and rejects disposed containers", async () => {
    const created: string[] = [];
    const ReqCtx = Token.create<string>("ReqCtx");
    const HookToken = Token.create<string>("Hook");

    const container = new ContainerBuilder()
      .bindExternal(ReqCtx)
      .asScoped()
      .done()
      .bindMany(HookToken)
      .toFactory(() => {
        created.push("singleton-hook");
        return "s-hook";
      })
      .asSingleton()
      .done()
      .bindMany(HookToken)
      .toFactory((ctx) => {
        created.push(`scoped-hook:${ctx}`);
        return `scoped:${ctx}`;
      }, [ReqCtx])
      .asScoped()
      .done()
      .bindMany(HookToken)
      .toFactory(() => {
        created.push("transient-hook");
        return "t-hook";
      })
      .asTransient()
      .done()
      .build();

    // Must initialize ONLY the singleton hook without touching scoped/transient siblings
    await container.initializeAsync();
    expect(created).toEqual(["singleton-hook"]);

    await using scope = container.createScope((s) => s.provide(ReqCtx, "req-1"));
    expect(scope.resolveMany(HookToken)).toEqual(["s-hook", "scoped:req-1", "t-hook"]);
    expect(created).toEqual(["singleton-hook", "scoped-hook:req-1", "transient-hook"]);

    await container.disposeAsync();

    // Empty disposed container must still throw DisposedScopeError on initializeAsync()
    const empty = new ContainerBuilder().build();
    await empty.disposeAsync();
    await expect(empty.initializeAsync()).rejects.toThrow(DisposedScopeError);
  });
});
