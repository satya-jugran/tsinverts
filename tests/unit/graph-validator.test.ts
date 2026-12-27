import { describe, expect, it } from "vitest";
import {
  AsyncResolutionRequiredError,
  BindingNotFoundError,
  CaptiveDependencyError,
  CircularDependencyError,
  ContainerBuilder,
  ContainerValidationError,
  Token,
} from "../../src/index.js";

describe("DependencyGraphValidator & Runtime Guards", () => {
  it("detects missing required bindings during build() with resolution path", () => {
    const Missing = Token.create<string>("Missing");
    const Consumer = Token.create<string>("Consumer");

    const builder = new ContainerBuilder()
      .bind(Consumer)
      .toFactory((m) => m, [Missing])
      .asSingleton()
      .done();

    const report = builder.validate();
    expect(report.valid).toBe(false);
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]).toBeInstanceOf(BindingNotFoundError);
    expect(() => builder.build()).toThrow(BindingNotFoundError);
  });

  it("detects direct and indirect circular dependencies with full cycle trace", () => {
    const A = Token.create<string>("A");
    const B = Token.create<string>("B");
    const C = Token.create<string>("C");

    const builder = new ContainerBuilder()
      .bind(A)
      .toFactory((b) => b, [B])
      .done()
      .bind(B)
      .toFactory((c) => c, [C])
      .done()
      .bind(C)
      .toFactory((a) => a, [A])
      .done();

    try {
      builder.build();
      expect.unreachable("Should have thrown CircularDependencyError");
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(CircularDependencyError);
      const err = error as CircularDependencyError;
      expect(err.cycle.map((t) => t.name)).toEqual(["A", "B", "C", "A"]);
    }
  });

  it("detects captive dependencies: direct, transitive via Transient, via Alias, via External, and via Lazy", () => {
    const ScopedDep = Token.create<string>("ScopedDep");
    const TransientBridge = Token.create<string>("TransientBridge");
    const ExternalScoped = Token.create<string>("ExternalScoped");
    const AliasToScoped = Token.create<string>("AliasToScoped");

    // 1. Direct Singleton -> Scoped
    const b1 = new ContainerBuilder()
      .bind(ScopedDep)
      .toFactory(() => "s")
      .asScoped()
      .done()
      .bind(Token.create<string>("S1"))
      .toFactory((s) => s, [ScopedDep])
      .asSingleton()
      .done();
    expect(() => b1.build()).toThrow(CaptiveDependencyError);

    // 2. Transitive Singleton -> Transient -> Scoped
    const b2 = new ContainerBuilder()
      .bind(ScopedDep)
      .toFactory(() => "s")
      .asScoped()
      .done()
      .bind(TransientBridge)
      .toFactory((s) => s, [ScopedDep])
      .asTransient()
      .done()
      .bind(Token.create<string>("S2"))
      .toFactory((t) => t, [TransientBridge])
      .asSingleton()
      .done();
    expect(() => b2.build()).toThrow(CaptiveDependencyError);

    // 3. Singleton -> Lazy(Scoped)
    const b3 = new ContainerBuilder()
      .bind(ScopedDep)
      .toFactory(() => "s")
      .asScoped()
      .done()
      .bind(Token.create<string>("S3"))
      .toFactory((getS) => getS(), [Token.lazy(ScopedDep)])
      .asSingleton()
      .done();
    expect(() => b3.build()).toThrow(CaptiveDependencyError);

    // 4. Singleton -> External Scoped slot
    const b4 = new ContainerBuilder()
      .bindExternal(ExternalScoped)
      .asScoped()
      .done()
      .bind(Token.create<string>("S4"))
      .toFactory((e) => e, [ExternalScoped])
      .asSingleton()
      .done();
    expect(() => b4.build()).toThrow(CaptiveDependencyError);

    // 5. Singleton -> Alias -> Scoped
    const b5 = new ContainerBuilder()
      .bind(ScopedDep)
      .toFactory(() => "s")
      .asScoped()
      .done()
      .bind(AliasToScoped)
      .toAlias(ScopedDep)
      .done()
      .bind(Token.create<string>("S5"))
      .toFactory((a) => a, [AliasToScoped])
      .asSingleton()
      .done();
    expect(() => b5.build()).toThrow(CaptiveDependencyError);
  });

  it("aggregates multiple validation failures into ContainerValidationError", () => {
    const Missing1 = Token.create<string>("Missing1");
    const Missing2 = Token.create<string>("Missing2");
    const Consumer = Token.create<string>("Consumer");

    const builder = new ContainerBuilder()
      .bind(Consumer)
      .toFactory((a, b) => `${a}${b}`, [Missing1, Missing2])
      .done();

    try {
      builder.build();
      expect.unreachable("Should have thrown ContainerValidationError");
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ContainerValidationError);
      expect((error as ContainerValidationError).issues).toHaveLength(2);
    }
  });

  it("still enforces runtime cycle & captive-dependency guards inside dynamic factories when validateOnBuild is false", () => {
    const DynA = Token.create<string>("DynA");
    const DynB = Token.create<string>("DynB");
    const Scoped = Token.create<string>("Scoped");
    const SingletonDyn = Token.create<string>("SingletonDyn");

    using container = new ContainerBuilder()
      .bind(DynA)
      .toDynamicFactory((r) => r.resolve(DynB))
      .done()
      .bind(DynB)
      .toDynamicFactory((r) => r.resolve(DynA))
      .done()
      .bind(Scoped)
      .toFactory(() => "scoped")
      .asScoped()
      .done()
      .bind(SingletonDyn)
      .toDynamicFactory((r) => r.resolve(Scoped))
      .asSingleton()
      .done()
      .build({ validateOnBuild: false });

    expect(() => container.resolve(DynA)).toThrow(CircularDependencyError);
    expect(() => container.resolve(SingletonDyn)).toThrow(CaptiveDependencyError);
  });

  it("detects captive dependencies across 2nd+ bindMany() bindings (including lazy & lazyAsync)", () => {
    const ScopedCtx = Token.create<string>("ScopedCtx");
    const PluginToken = Token.create<string>("Plugin");
    const HostToken = Token.create<readonly string[]>("Host");

    // 1st plugin is safe Transient, 2nd plugin is captive Transient -> Scoped
    const b1 = new ContainerBuilder()
      .bindExternal(ScopedCtx)
      .asScoped()
      .done()
      .bindMany(PluginToken)
      .toFactory(() => "safe")
      .asTransient()
      .done()
      .bindMany(PluginToken)
      .toFactory((ctx) => `captive:${ctx}`, [ScopedCtx])
      .asTransient()
      .done()
      .bind(HostToken)
      .toFactory((plugins) => plugins, [Token.many(PluginToken)])
      .asSingleton()
      .done();

    expect(() => b1.build()).toThrow(CaptiveDependencyError);

    // 1st plugin is safe Transient, 2nd plugin is captive Transient -> Token.lazyAsync(Scoped)
    const b2 = new ContainerBuilder()
      .bindExternal(ScopedCtx)
      .asScoped()
      .done()
      .bindMany(PluginToken)
      .toFactory(() => "safe")
      .asTransient()
      .done()
      .bindMany(PluginToken)
      .toFactory((getCtx) => String(typeof getCtx), [Token.lazyAsync(ScopedCtx)])
      .asTransient()
      .done()
      .bind(HostToken)
      .toFactory((plugins) => plugins, [Token.many(PluginToken)])
      .asSingleton()
      .done();

    expect(() => b2.build()).toThrow(CaptiveDependencyError);
  });

  it("rejects synchronous Token.lazy() over async targets at build() while allowing Token.lazyAsync()", () => {
    const AsyncDb = Token.create<string>("AsyncDb");
    const BadConsumer = Token.create<() => string>("BadConsumer");
    const GoodConsumer = Token.create<() => Promise<string>>("GoodConsumer");

    const bad = new ContainerBuilder()
      .bind(AsyncDb)
      .toAsyncFactory(async () => "db")
      .asSingleton()
      .done()
      .bind(BadConsumer)
      .toFactory((getDb) => getDb, [Token.lazy(AsyncDb)])
      .asSingleton()
      .done();

    expect(() => bad.build()).toThrow(AsyncResolutionRequiredError);

    using good = new ContainerBuilder()
      .bind(AsyncDb)
      .toAsyncFactory(async () => "db")
      .asSingleton()
      .done()
      .bind(GoodConsumer)
      .toFactory((getDb) => getDb, [Token.lazyAsync(AsyncDb)])
      .asSingleton()
      .done()
      .build();

    expect(good.has(GoodConsumer)).toBe(true);
  });
});
