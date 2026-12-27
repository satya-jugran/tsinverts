import { describe, expect, it } from "vitest";
import {
  AsyncDisposalRequiredError,
  ContainerBuilder,
  DisposedScopeError,
  Token,
} from "../../src/index.js";

describe("Explicit Lifecycle & LIFO Disposal", () => {
  it("disposes Scoped and Transient resources in strict LIFO order using Symbol.dispose and onDispose", () => {
    const events: string[] = [];

    class SyncResource implements Disposable {
      readonly name: string;
      constructor(name: string) {
        this.name = name;
        events.push(`create:${name}`);
      }
      [Symbol.dispose](): void {
        events.push(`dispose:${this.name}`);
      }
    }

    const DbToken = Token.create<SyncResource>("Db");
    const RepoToken = Token.create<SyncResource>("Repo");
    const UnownedToken = Token.create<SyncResource>("Unowned");
    const HookedToken = Token.create<{ readonly label: string }>("Hooked");

    const container = new ContainerBuilder()
      .bind(DbToken)
      .toFactory(() => new SyncResource("db"))
      .asScoped()
      .done()
      .bind(RepoToken)
      .toFactory((_db) => new SyncResource("repo"), [DbToken])
      .asTransient() // disposed by default!
      .done()
      .bind(UnownedToken)
      .toFactory(() => new SyncResource("unowned"))
      .asTransient()
      .ownedByContainer(false) // caller takes ownership
      .done()
      .bind(HookedToken)
      .toFactory(() => {
        events.push("create:hooked");
        return { label: "hooked" };
      })
      .asScoped()
      .onDispose((item) => {
        events.push(`hook:${item.label}`);
      })
      .done()
      .build();

    {
      using scope = container.createScope();
      scope.resolve(RepoToken);
      scope.resolve(UnownedToken);
      scope.resolve(HookedToken);
    }

    expect(events).toEqual([
      "create:db",
      "create:repo",
      "create:unowned",
      "create:hooked",
      "hook:hooked",
      "dispose:repo",
      "dispose:db",
    ]);

    container.dispose();
  });

  it("tracks Transient disposables created for a Singleton on the root Container, not the triggering request scope", async () => {
    const disposed: string[] = [];

    class Handle implements Disposable {
      [Symbol.dispose](): void {
        disposed.push("handle");
      }
    }
    class SingletonOwner {
      readonly handle: Handle;
      constructor(handle: Handle) {
        this.handle = handle;
      }
    }

    const HandleToken = Token.create<Handle>("Handle");
    const OwnerToken = Token.create<SingletonOwner>("Owner");

    const container = new ContainerBuilder()
      .bind(HandleToken)
      .toClass(Handle)
      .asTransient()
      .done()
      .bind(OwnerToken)
      .toClass(SingletonOwner, [HandleToken])
      .asSingleton()
      .done()
      .build();

    {
      using requestScope = container.createScope();
      requestScope.resolve(OwnerToken);
    }
    // Request scope closing must NOT dispose the singleton's owned handle!
    expect(disposed).toEqual([]);

    await container.disposeAsync();
    expect(disposed).toEqual(["handle"]);
  });

  it("cascades disposal to open child scopes in LIFO order before parent resources and detaches self-disposed children", async () => {
    const events: string[] = [];

    class AsyncRes implements AsyncDisposable {
      readonly tag: string;
      constructor(tag: string) {
        this.tag = tag;
      }
      async [Symbol.asyncDispose](): Promise<void> {
        await Promise.resolve();
        events.push(`dispose:${this.tag}`);
      }
    }

    const ParentToken = Token.create<AsyncRes>("Parent");
    const ChildToken = Token.create<AsyncRes>("Child");

    const container = new ContainerBuilder()
      .bind(ParentToken)
      .toFactory(() => new AsyncRes("parent"))
      .asScoped()
      .done()
      .bind(ChildToken)
      .toFactory(() => new AsyncRes("child"))
      .asScoped()
      .done()
      .build();

    const parent = container.createScope();
    parent.resolve(ParentToken);

    const child1 = parent.createScope();
    child1.resolve(ChildToken);
    // child1 self-disposes early
    await child1.disposeAsync();
    expect(events).toEqual(["dispose:child"]);

    const child2 = parent.createScope();
    child2.resolve(ChildToken);
    const child3 = parent.createScope();
    child3.resolve(ChildToken);

    // Disposing parent cascades to child3, then child2, then parent's own resource
    await parent.disposeAsync();
    expect(events).toEqual([
      "dispose:child",
      "dispose:child",
      "dispose:child",
      "dispose:parent",
    ]);
    expect(child2.isDisposed).toBe(true);
    expect(child3.isDisposed).toBe(true);
    expect(parent.isDisposed).toBe(true);

    // Idempotent second disposal
    await parent.disposeAsync();
    expect(events).toHaveLength(4);

    // Operations on disposed scope throw DisposedScopeError
    expect(() => parent.resolve(ParentToken)).toThrow(DisposedScopeError);
    expect(() => parent.createScope()).toThrow(DisposedScopeError);

    await container.disposeAsync();
  });

  it("throws AsyncDisposalRequiredError when sync dispose() encounters async-only disposables or async onDispose hooks", async () => {
    class AsyncOnly implements AsyncDisposable {
      async [Symbol.asyncDispose](): Promise<void> {
        await Promise.resolve();
      }
    }

    const AsyncToken = Token.create<AsyncOnly>("AsyncOnly");
    const AsyncHookToken = Token.create<string>("AsyncHook");

    const container = new ContainerBuilder()
      .bind(AsyncToken)
      .toClass(AsyncOnly)
      .asScoped()
      .done()
      .bind(AsyncHookToken)
      .toFactory(() => "x")
      .asScoped()
      .onDispose(async () => {
        await Promise.resolve();
      })
      .done()
      .build();

    const scope1 = container.createScope();
    scope1.resolve(AsyncToken);
    expect(() => scope1.dispose()).toThrow(AsyncDisposalRequiredError);
    // Still safely disposable asynchronously
    await scope1.disposeAsync();

    const scope2 = container.createScope();
    scope2.resolve(AsyncHookToken);
    expect(() => scope2.dispose()).toThrow(AsyncDisposalRequiredError);

    await container.disposeAsync();
  });

  it("executes all remaining disposers and aggregates multiple errors into AggregateError", async () => {
    const ran: string[] = [];

    const A = Token.create<string>("A");
    const B = Token.create<string>("B");
    const C = Token.create<string>("C");

    const container = new ContainerBuilder()
      .bind(A)
      .toFactory(() => "a")
      .asScoped()
      .onDispose(() => {
        ran.push("A");
        throw new Error("fail-A");
      })
      .done()
      .bind(B)
      .toFactory(() => "b")
      .asScoped()
      .onDispose(() => {
        ran.push("B");
      })
      .done()
      .bind(C)
      .toFactory(() => "c")
      .asScoped()
      .onDispose(async () => {
        await Promise.resolve();
        ran.push("C");
        throw new Error("fail-C");
      })
      .done()
      .build();

    const scope = container.createScope();
    scope.resolve(A);
    scope.resolve(B);
    scope.resolve(C);

    await expect(scope.disposeAsync()).rejects.toThrow(AggregateError);
    expect(ran).toEqual(["C", "B", "A"]);

    await container.disposeAsync();
  });

  it("handles sync cascading child disposal and aggregates synchronous disposal errors", () => {
    const order: string[] = [];
    const A = Token.create<string>("SyncA");
    const B = Token.create<string>("SyncB");

    const container = new ContainerBuilder()
      .bind(A)
      .toFactory(() => "a")
      .asScoped()
      .onDispose(() => {
        order.push("A");
        throw new Error("sync-fail-A");
      })
      .done()
      .bind(B)
      .toFactory(() => "b")
      .asScoped()
      .onDispose(() => {
        order.push("B");
        throw new Error("sync-fail-B");
      })
      .done()
      .build();

    const parent = container.createScope();
    parent.resolve(A);
    const child = parent.createScope();
    child.resolve(B);

    expect(() => parent.dispose()).toThrow(AggregateError);
    expect(order).toEqual(["B", "A"]);
    // Idempotent sync double-dispose
    parent.dispose();
    container.dispose();
  });

  it("immediately disposes late-settling async resources and rejects with DisposedScopeError when scope disposes mid-flight", async () => {
    const disposed: string[] = [];

    const createDeferred = <T>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };

    const scopedDeferred = createDeferred<void>();
    const transientDeferred = createDeferred<void>();
    const singletonDeferred = createDeferred<void>();

    const makeAsyncDisposable = (name: string): AsyncDisposable => ({
      async [Symbol.asyncDispose](): Promise<void> {
        await Promise.resolve();
        disposed.push(name);
      },
    });

    const SlowScoped = Token.create<AsyncDisposable>("SlowScoped");
    const SlowTransient = Token.create<AsyncDisposable>("SlowTransient");
    const SlowSingleton = Token.create<AsyncDisposable>("SlowSingleton");

    const container = new ContainerBuilder()
      .bind(SlowScoped)
      .toAsyncFactory(async () => {
        await scopedDeferred.promise;
        return makeAsyncDisposable("scoped");
      })
      .asScoped()
      .done()
      .bind(SlowTransient)
      .toAsyncFactory(async () => {
        await transientDeferred.promise;
        return makeAsyncDisposable("transient");
      })
      .asTransient()
      .done()
      .bind(SlowSingleton)
      .toAsyncFactory(async () => {
        await singletonDeferred.promise;
        return makeAsyncDisposable("singleton");
      })
      .asSingleton()
      .done()
      .build();

    const scope = container.createScope();
    const pendingScoped = scope.resolveAsync(SlowScoped);
    const pendingTransient = scope.resolveAsync(SlowTransient);
    // Singleton started from child scope must survive child scope disposal until root disposes
    const pendingSingleton = scope.resolveAsync(SlowSingleton);

    // Dispose child scope BEFORE any async factories finish
    await scope.disposeAsync();

    // Now let scoped & transient settle late: they must be immediately disposed and reject
    scopedDeferred.resolve();
    transientDeferred.resolve();

    await expect(pendingScoped).rejects.toThrow(DisposedScopeError);
    await expect(pendingTransient).rejects.toThrow(DisposedScopeError);
    expect(disposed).toEqual(["scoped", "transient"]);

    // Now dispose root container before singleton finishes: late singleton must also be disposed
    await container.disposeAsync();
    singletonDeferred.resolve();

    await expect(pendingSingleton).rejects.toThrow(DisposedScopeError);
    expect(disposed).toEqual(["scoped", "transient", "singleton"]);
  });

  it("suppresses unhandled rejection when sync dispose() encounters a rejecting async onDispose hook", async () => {
    let unhandled: unknown = undefined;
    const listener = (reason: unknown): void => {
      unhandled = reason;
    };
    process.on("unhandledRejection", listener);

    try {
      const T = Token.create<string>("RejectingHook");
      const container = new ContainerBuilder()
        .bind(T)
        .toFactory(() => "val")
        .asScoped()
        .onDispose(async () => {
          await Promise.resolve();
          throw new Error("async-hook-boom");
        })
        .done()
        .build();

      const scope = container.createScope();
      scope.resolve(T);
      expect(() => scope.dispose()).toThrow(AsyncDisposalRequiredError);

      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toBeUndefined();
      await container.disposeAsync();
    } finally {
      process.off("unhandledRejection", listener);
    }
  });
});
