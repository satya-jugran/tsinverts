import { describe, expect, it } from "vitest";
import {
  AsyncDisposalRequiredError,
  CaptiveDependencyError,
  ContainerBuilder,
  DisposedScopeError,
  ScopedResolutionError,
  ScopeFactoryToken,
  Token,
  disposeResourcesLifoSync,
  type Scope,
  type ScopeFactory,
  type ServiceResolver,
} from "../../src/index.js";

describe("v1.1.0 Bug Fixes & Ergonomic Primitives", () => {
  it("allows retained ServiceResolver from toDynamicFactory/toAsyncDynamicFactory to resolve post-construction without false cycles while preserving captive checks", async () => {
    class SyncDispatcher {
      readonly #resolver: ServiceResolver;
      constructor(resolver: ServiceResolver) {
        this.#resolver = resolver;
      }
      dispatch(token: Token<unknown>): unknown {
        return this.#resolver.resolve(token);
      }
    }

    class AsyncDispatcher {
      readonly #resolver: ServiceResolver;
      constructor(resolver: ServiceResolver) {
        this.#resolver = resolver;
      }
      async dispatchAsync(token: Token<unknown>): Promise<unknown> {
        return await this.#resolver.resolveAsync(token);
      }
    }

    class HandlerA {
      readonly dispatcher: SyncDispatcher;
      constructor(dispatcher: SyncDispatcher) {
        this.dispatcher = dispatcher;
      }
    }

    class AsyncHandlerA {
      readonly dispatcher: AsyncDispatcher;
      constructor(dispatcher: AsyncDispatcher) {
        this.dispatcher = dispatcher;
      }
    }

    const SyncDispatcherToken = Token.create<SyncDispatcher>("SyncDispatcher");
    const AsyncDispatcherToken = Token.create<AsyncDispatcher>("AsyncDispatcher");
    const HandlerAToken = Token.create<HandlerA>("HandlerA");
    const AsyncHandlerAToken = Token.create<AsyncHandlerA>("AsyncHandlerA");
    const ScopedToken = Token.create<string>("ScopedService");

    await using container = new ContainerBuilder()
      .bind(SyncDispatcherToken)
      .toDynamicFactory((resolver) => new SyncDispatcher(resolver))
      .asSingleton()
      .done()
      .bind(AsyncDispatcherToken)
      .toAsyncDynamicFactory(async (resolver) => {
        await Promise.resolve();
        return new AsyncDispatcher(resolver);
      })
      .asSingleton()
      .done()
      .bind(HandlerAToken)
      .toClass(HandlerA, [SyncDispatcherToken])
      .asTransient()
      .done()
      .bind(AsyncHandlerAToken)
      .toClass(AsyncHandlerA, [AsyncDispatcherToken])
      .asTransient()
      .done()
      .bind(ScopedToken)
      .toFactory(() => "scoped")
      .asScoped()
      .done()
      .build();

    // First resolve HandlerA so SyncDispatcher is created WITH HandlerA on the active stack
    const handler1 = container.resolve(HandlerAToken);
    // Post-construction call back to HandlerAToken must NOT throw false CircularDependencyError
    const handler2 = handler1.dispatcher.dispatch(HandlerAToken);
    expect(handler2).toBeInstanceOf(HandlerA);

    // Same for async dynamic factory
    const asyncHandler1 = await container.resolveAsync(AsyncHandlerAToken);
    const asyncHandler2 = await asyncHandler1.dispatcher.dispatchAsync(AsyncHandlerAToken);
    expect(asyncHandler2).toBeInstanceOf(AsyncHandlerA);

    // Retained resolver on a Singleton STILL enforces runtime captive-dependency protection
    expect(() => handler1.dispatcher.dispatch(ScopedToken)).toThrow(CaptiveDependencyError);
    await expect(asyncHandler1.dispatcher.dispatchAsync(ScopedToken)).rejects.toThrow(
      CaptiveDependencyError,
    );
  });

  it("preserves CaptiveDependencyError when a retained ServiceResolver lives inside a Transient dependency of a Singleton", async () => {
    class TransientDispatcher {
      readonly #resolver: ServiceResolver;
      constructor(resolver: ServiceResolver) {
        this.#resolver = resolver;
      }
      dispatch(token: Token<unknown>): unknown {
        return this.#resolver.resolve(token);
      }
      async dispatchAsync(token: Token<unknown>): Promise<unknown> {
        return await this.#resolver.resolveAsync(token);
      }
    }

    class SingletonHost {
      readonly dispatcher: TransientDispatcher;
      constructor(dispatcher: TransientDispatcher) {
        this.dispatcher = dispatcher;
      }
    }

    const SyncDispToken = Token.create<TransientDispatcher>("SyncDisp");
    const AsyncDispToken = Token.create<TransientDispatcher>("AsyncDisp");
    const SyncHostToken = Token.create<SingletonHost>("SyncHost");
    const AsyncHostToken = Token.create<SingletonHost>("AsyncHost");
    const ScopedToken = Token.create<string>("ScopedService");

    for (const allowScopedOnRoot of [false, true]) {
      await using container = new ContainerBuilder()
        .bind(SyncDispToken)
        .toDynamicFactory((r) => new TransientDispatcher(r))
        .asTransient()
        .done()
        .bind(AsyncDispToken)
        .toAsyncDynamicFactory(async (r) => {
          await Promise.resolve();
          return new TransientDispatcher(r);
        })
        .asTransient()
        .done()
        .bind(SyncHostToken)
        .toClass(SingletonHost, [SyncDispToken])
        .asSingleton()
        .done()
        .bind(AsyncHostToken)
        .toClass(SingletonHost, [AsyncDispToken])
        .asSingleton()
        .done()
        .bind(ScopedToken)
        .toFactory(() => "scoped")
        .asScoped()
        .done()
        .build({ allowScopedOnRoot });

      await using scope = container.createScope();
      const syncHost = scope.resolve(SyncHostToken);
      const asyncHost = await scope.resolveAsync(AsyncHostToken);

      // Must throw CaptiveDependencyError (NOT ScopedResolutionError and NOT silently succeed!)
      expect(() => syncHost.dispatcher.dispatch(ScopedToken)).toThrow(CaptiveDependencyError);
      await expect(asyncHost.dispatcher.dispatchAsync(ScopedToken)).rejects.toThrow(
        CaptiveDependencyError,
      );
    }
  });

  it("rejects resolving Scoped bindings directly from root Container unless allowScopedOnRoot is true", async () => {
    const ScopedToken = Token.create<{ readonly id: number }>("Scoped");
    const AsyncScopedToken = Token.create<{ readonly id: number }>("AsyncScoped");
    const TransientWrapperToken = Token.create<{ readonly scoped: { readonly id: number } }>(
      "TransientWrapper",
    );

    const buildContainer = (allowScopedOnRoot?: boolean) =>
      new ContainerBuilder()
        .bind(ScopedToken)
        .toFactory(() => ({ id: Math.random() }))
        .asScoped()
        .done()
        .bind(AsyncScopedToken)
        .toAsyncFactory(async () => ({ id: Math.random() }))
        .asScoped()
        .done()
        .bind(TransientWrapperToken)
        .toFactory((scoped) => ({ scoped }), [ScopedToken])
        .asTransient()
        .done()
        .build(allowScopedOnRoot !== undefined ? { allowScopedOnRoot } : undefined);

    await using strictContainer = buildContainer();
    expect(() => strictContainer.resolve(ScopedToken)).toThrow(ScopedResolutionError);
    expect(() => strictContainer.resolve(TransientWrapperToken)).toThrow(ScopedResolutionError);
    await expect(strictContainer.resolveAsync(AsyncScopedToken)).rejects.toThrow(
      ScopedResolutionError,
    );

    // Child scopes resolve Scoped bindings normally
    await using childScope = strictContainer.createScope();
    expect(childScope.resolve(ScopedToken)).toBe(childScope.resolve(ScopedToken));
    expect(await childScope.resolveAsync(AsyncScopedToken)).toBe(
      await childScope.resolveAsync(AsyncScopedToken),
    );

    // Opt-in escape hatch allows root Scoped resolution
    await using permissiveContainer = buildContainer(true);
    expect(permissiveContainer.resolve(ScopedToken)).toBe(
      permissiveContainer.resolve(ScopedToken),
    );
    expect(await permissiveContainer.resolveAsync(AsyncScopedToken)).toBe(
      await permissiveContainer.resolveAsync(AsyncScopedToken),
    );
  });

  it("disposes intermediate owned resources in LIFO order when synchronous decorated creation throws", () => {
    const events: string[] = [];

    class InnerHandle implements Disposable {
      [Symbol.dispose](): void {
        events.push("dispose:inner");
      }
    }

    const ServiceToken = Token.create<InnerHandle>("Service");

    using container = new ContainerBuilder()
      .bind(ServiceToken)
      .toClass(InnerHandle)
      .asScoped()
      .done()
      .decorateFactory(ServiceToken, () => {
        throw new Error("decorator-boom");
      })
      .build();

    using scope = container.createScope();
    expect(() => scope.resolve(ServiceToken)).toThrow("decorator-boom");
    expect(events).toEqual(["dispose:inner"]);

    // Verify disposeResourcesLifoSync aggregates multiple errors cleanly
    expect(() =>
      disposeResourcesLifoSync([
        {
          instance: "a",
          hook: () => {
            throw new Error("err-a");
          },
        },
        {
          instance: "b",
          hook: () => {
            throw new Error("err-b");
          },
        },
      ]),
    ).toThrow(AggregateError);
  });

  it("initiates and awaits AsyncDisposable-only unwind during sync decorated throw and rejects direct disposeResourcesLifoSync calls", async () => {
    const events: string[] = [];

    class AsyncOnlyInner implements AsyncDisposable {
      readonly #label: string;
      constructor(label: string) {
        this.#label = label;
      }
      async [Symbol.asyncDispose](): Promise<void> {
        events.push(`start:${this.#label}`);
        await new Promise((r) => setTimeout(r, 10));
        events.push(`done:${this.#label}`);
      }
    }

    const AsyncInnerToken = Token.create<AsyncOnlyInner>("AsyncInner");

    await using container = new ContainerBuilder()
      .bind(AsyncInnerToken)
      .toFactory(() => new AsyncOnlyInner("inner"))
      .asScoped()
      .done()
      .decorateFactory(AsyncInnerToken, () => {
        throw new Error("sync-decorator-boom");
      })
      .build();

    {
      await using scope = container.createScope();
      expect(() => scope.resolve(AsyncInnerToken)).toThrow("sync-decorator-boom");
      // Initiated immediately during unwind
      expect(events).toEqual(["start:inner"]);
    }
    // await using scope.disposeAsync() deterministically awaited async unwind completion!
    expect(events).toEqual(["start:inner", "done:inner"]);

    // Direct public disposeResourcesLifoSync invocation on AsyncDisposable-only resource
    let directDisposed = false;
    const directAsyncOnly: AsyncDisposable = {
      async [Symbol.asyncDispose](): Promise<void> {
        directDisposed = true;
        await Promise.resolve();
        throw new Error("suppressed-unhandled");
      },
    };
    expect(() =>
      disposeResourcesLifoSync([{ instance: directAsyncOnly, hook: undefined }]),
    ).toThrow(AsyncDisposalRequiredError);
    expect(directDisposed).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
  });

  it("isolates decorated bindExternal().asScoped() across sibling scopes for dynamic-factory deps and never caches on root Container", async () => {
    let txCounter = 0;
    let wrapperDisposeCount = 0;
    const TenantToken = Token.create<string>("Tenant");
    const TxToken = Token.create<{ readonly txId: number }>("Tx");
    const DynamicTxLookupToken = Token.create<{ readonly txId: number }>("DynamicTxLookup");

    // 1. Dynamic-factory dependency inside decorator (statistically opaque dependencies = [])
    await using dynContainer = new ContainerBuilder()
      .bindExternal(TenantToken)
      .asScoped()
      .done()
      .bind(TxToken)
      .toFactory(() => ({ txId: ++txCounter }))
      .asScoped()
      .done()
      .bind(DynamicTxLookupToken)
      .toDynamicFactory((r) => r.resolve(TxToken))
      .asTransient()
      .done()
      .decorateFactory(
        TenantToken,
        (tenant, tx) => `${tenant}:dyn-tx-${tx.txId}`,
        [DynamicTxLookupToken],
      )
      .build();

    await using requestScope = dynContainer.createScope((s) => {
      s.provide(TenantToken, "acme");
    });
    await using childTx1 = requestScope.createScope();
    await using childTx2 = requestScope.createScope();

    expect(childTx1.resolve(TenantToken)).toBe("acme:dyn-tx-1");
    expect(childTx1.resolve(TenantToken)).toBe("acme:dyn-tx-1");
    expect(childTx2.resolve(TenantToken)).toBe("acme:dyn-tx-2");
    expect(await childTx2.resolveAsync(TenantToken)).toBe("acme:dyn-tx-2");

    // 2. Root fallback via configureRoot must NOT cache Scoped wrapper on root Container
    class DisposableTenant implements Disposable {
      readonly value: string;
      constructor(value: string) {
        this.value = value;
      }
      [Symbol.dispose](): void {
        wrapperDisposeCount += 1;
      }
    }

    const RootFallbackToken = Token.create<DisposableTenant>("RootFallback");
    const rootFallback = new DisposableTenant("default");

    await using fallbackContainer = new ContainerBuilder()
      .bindExternal(RootFallbackToken)
      .asScoped()
      .done()
      .decorateFactory(RootFallbackToken, (inner) => new DisposableTenant(`wrap(${inner.value})`))
      .build({
        configureRoot: (s) => {
          s.provide(RootFallbackToken, rootFallback);
        },
      });

    // Direct root resolve still throws ScopedResolutionError
    expect(() => fallbackContainer.resolve(RootFallbackToken)).toThrow(ScopedResolutionError);

    let w1: DisposableTenant;
    let w2: DisposableTenant;
    {
      await using s1 = fallbackContainer.createScope();
      w1 = s1.resolve(RootFallbackToken);
      expect(s1.resolve(RootFallbackToken)).toBe(w1);
      expect(w1.value).toBe("wrap(default)");
    }
    expect(wrapperDisposeCount).toBe(1);

    {
      await using s2 = fallbackContainer.createScope();
      w2 = s2.resolve(RootFallbackToken);
      expect(w2).not.toBe(w1);
      expect(w2.value).toBe("wrap(default)");
    }
    expect(wrapperDisposeCount).toBe(2);
  });

  it("isolates decorated bindExternal bindings per child scope when a decorator has Scoped dependencies", () => {
    let txCounter = 0;
    const TenantToken = Token.create<string>("Tenant");
    const TxToken = Token.create<{ readonly txId: number }>("Tx");

    using container = new ContainerBuilder()
      .bindExternal(TenantToken)
      .asScoped()
      .done()
      .bind(TxToken)
      .toFactory(() => ({ txId: ++txCounter }))
      .asScoped()
      .done()
      .decorateFactory(TenantToken, (tenant, tx) => `${tenant}:tx-${tx.txId}`, [TxToken])
      .build();

    using requestScope = container.createScope((s) => {
      s.provide(TenantToken, "acme");
    });

    using childTx1 = requestScope.createScope();
    using childTx2 = requestScope.createScope();

    const r1 = childTx1.resolve(TenantToken);
    const r1Again = childTx1.resolve(TenantToken);
    const r2 = childTx2.resolve(TenantToken);

    expect(r1).toBe("acme:tx-1");
    expect(r1Again).toBe(r1);
    expect(r2).toBe("acme:tx-2");
    expect(r1).not.toBe(r2);
  });

  it("provides built-in ScopeFactoryToken automatically to Singletons, supports mermaid inspection, and allows test overrides", async () => {
    const ReqIdToken = Token.create<string>("ReqId");
    const ScopedHandlerToken = Token.create<string>("ScopedHandler");

    class WorkerHost {
      readonly #scopes: ScopeFactory;
      constructor(scopes: ScopeFactory) {
        this.#scopes = scopes;
      }
      async run(reqId: string): Promise<string> {
        await using scope = this.#scopes.createScope((s) => {
          s.provide(ReqIdToken, reqId);
        });
        return scope.resolve(ScopedHandlerToken);
      }
    }

    const WorkerHostToken = Token.create<WorkerHost>("WorkerHost");

    const container = new ContainerBuilder()
      .bindExternal(ReqIdToken)
      .asScoped()
      .done()
      .bind(ScopedHandlerToken)
      .toFactory((id) => `handled:${id}`, [ReqIdToken])
      .asScoped()
      .done()
      .bind(WorkerHostToken)
      .toClass(WorkerHost, [ScopeFactoryToken])
      .asSingleton()
      .done()
      .build();

    expect(container.has(ScopeFactoryToken)).toBe(true);
    const directFactory = container.resolve(ScopeFactoryToken);
    expect(await container.resolveAsync(ScopeFactoryToken)).toBe(directFactory);
    expect(container.resolveMany(ScopeFactoryToken)).toEqual([directFactory]);
    expect(await container.resolveManyAsync(ScopeFactoryToken)).toEqual([directFactory]);

    const mermaid = container.inspect().toMermaid();
    expect(mermaid).toContain("ScopeFactory (singleton, built-in)");

    // Resolving WorkerHost inside a short-lived child scope must still pin ScopeFactory to root
    let host: WorkerHost;
    {
      await using tempScope = container.createScope();
      host = tempScope.resolve(WorkerHostToken);
    }
    expect(await host.run("job-42")).toBe("handled:job-42");

    await container.disposeAsync();
    await expect(host.run("after-dispose")).rejects.toThrow(DisposedScopeError);

    // Override ScopeFactoryToken in tests
    let customCalls = 0;
    const mockFactory: ScopeFactory = {
      createScope(): Scope {
        customCalls += 1;
        return {} as Scope;
      },
    };
    using overridden = new ContainerBuilder()
      .override(ScopeFactoryToken)
      .toValue(mockFactory)
      .done()
      .build();
    overridden.resolve(ScopeFactoryToken).createScope();
    expect(customCalls).toBe(1);

    // Direct decorateFactory() and toAlias() on ScopeFactoryToken without override()
    let decoratedCalls = 0;
    const CustomFactoryToken = Token.create<ScopeFactory>("CustomScopeFactory");
    const ConsumerToken = Token.create<ScopeFactory>("SingletonConsumer");

    using decoratedContainer = new ContainerBuilder()
      .decorateFactory(ScopeFactoryToken, (inner) => ({
        createScope(configure): Scope {
          decoratedCalls += 1;
          return inner.createScope(configure);
        },
      }))
      .bind(CustomFactoryToken)
      .toAlias(ScopeFactoryToken)
      .done()
      .bind(ConsumerToken)
      .toFactory((sf) => sf, [CustomFactoryToken])
      .asSingleton()
      .done()
      .build();

    const aliasNode = decoratedContainer
      .inspect()
      .nodes.find((n) => n.tokenName === "CustomScopeFactory");
    expect(aliasNode?.lifetime).toBe("singleton");

    const aliasedFactory = decoratedContainer.resolve(ConsumerToken);
    expect(aliasedFactory).toBe(decoratedContainer.resolve(ScopeFactoryToken));
    using created = aliasedFactory.createScope();
    expect(created.isDisposed).toBe(false);
    expect(decoratedCalls).toBe(1);
  });

  it("supports ContainerBuilder.has(), tryBind(), tryBindExternal(), and ScopeConfigurator.hasExternal()/tryProvide()", () => {
    const LoggerToken = Token.create<string>("Logger");
    const ClockToken = Token.create<string>("Clock");
    const ReqCtxToken = Token.create<string>("ReqCtx");
    const UnboundExtToken = Token.create<string>("UnboundExt");

    const builder = new ContainerBuilder();
    expect(builder.has(LoggerToken)).toBe(false);

    // App binds custom Logger first
    builder.bind(LoggerToken).toValue("custom-pino").done();
    expect(builder.has(LoggerToken)).toBe(true);

    // Module applies defaults with tryBind/tryBindExternal without clobbering existing bindings
    builder
      .tryBind(LoggerToken)
      .toValue("default-noop")
      .asSingleton()
      .done()
      .tryBind(ClockToken)
      .toValue("system-clock")
      .asSingleton()
      .done()
      .tryBindExternal(ReqCtxToken)
      .asScoped()
      .done()
      .tryBindExternal(ReqCtxToken)
      .asSingleton()
      .done();

    using container = builder.build();
    expect(container.resolve(LoggerToken)).toBe("custom-pino");
    expect(container.resolve(ClockToken)).toBe("system-clock");

    let providedKnown = false;
    let providedUnknown = true;
    let hasKnown = false;
    let hasUnknown = true;

    using scope = container.createScope((s) => {
      hasKnown = s.hasExternal(ReqCtxToken);
      hasUnknown = s.hasExternal(UnboundExtToken);
      providedKnown = s.tryProvide(ReqCtxToken, "ctx-1");
      providedUnknown = s.tryProvide(UnboundExtToken, "ignored");
    });

    expect(hasKnown).toBe(true);
    expect(hasUnknown).toBe(false);
    expect(providedKnown).toBe(true);
    expect(providedUnknown).toBe(false);
    expect(scope.resolve(ReqCtxToken)).toBe("ctx-1");
  });
});
