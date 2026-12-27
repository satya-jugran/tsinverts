import { describe, expect, it } from "vitest";
import {
  ContainerBuilder,
  Token,
  type ResolutionInterceptor,
  type ResolutionInvocation,
} from "../../src/index.js";

describe("ResolutionInterceptor Chain of Responsibility", () => {
  it("executes interceptors in FIFO outer-to-inner order for sync and async resolutions", async () => {
    const trace: string[] = [];

    const first: ResolutionInterceptor = {
      intercept<T>(invocation: ResolutionInvocation, next: () => T): T {
        trace.push(`sync-1:before:${invocation.token.name}`);
        const res = next();
        trace.push(`sync-1:after:${invocation.token.name}`);
        return res;
      },
      async interceptAsync<T>(invocation: ResolutionInvocation, next: () => Promise<T>): Promise<T> {
        trace.push(`async-1:before:${invocation.token.name}`);
        const res = await next();
        trace.push(`async-1:after:${invocation.token.name}`);
        return res;
      },
    };

    // Fallback interceptor implementing only intercept() works for async too
    const second: ResolutionInterceptor = {
      intercept<T>(invocation: ResolutionInvocation, next: () => T): T {
        trace.push(`2:before:${invocation.token.name}:${invocation.isAsync}`);
        const res = next();
        trace.push(`2:after:${invocation.token.name}:${invocation.isAsync}`);
        return res;
      },
    };

    const SyncToken = Token.create<string>("Sync");
    const AsyncToken = Token.create<string>("Async");

    await using container = new ContainerBuilder()
      .addInterceptor(first)
      .addInterceptor(second)
      .bind(SyncToken)
      .toValue("hello")
      .done()
      .bind(AsyncToken)
      .toAsyncFactory(async () => {
        await Promise.resolve();
        return "world";
      })
      .asSingleton()
      .done()
      .build();

    expect(container.resolve(SyncToken)).toBe("hello");
    expect(trace).toEqual([
      "sync-1:before:Sync",
      "2:before:Sync:false",
      "2:after:Sync:false",
      "sync-1:after:Sync",
    ]);

    trace.length = 0;
    expect(await container.resolveAsync(AsyncToken)).toBe("world");
    expect(trace).toEqual([
      "async-1:before:Async",
      "2:before:Async:true",
      "2:after:Async:true",
      "async-1:after:Async",
    ]);
  });

  it("supports re-entrant retry interceptors invoking next() multiple times across downstream interceptors", async () => {
    let syncAttempts = 0;
    let asyncAttempts = 0;
    let downstreamSyncCalls = 0;
    let downstreamAsyncCalls = 0;

    const retryInterceptor: ResolutionInterceptor = {
      intercept<T>(_invocation: ResolutionInvocation, next: () => T): T {
        try {
          return next();
        } catch {
          return next();
        }
      },
      async interceptAsync<T>(
        _invocation: ResolutionInvocation,
        next: () => Promise<T>,
      ): Promise<T> {
        try {
          return await next();
        } catch {
          return await next();
        }
      },
    };

    const downstreamInterceptor: ResolutionInterceptor = {
      intercept<T>(_invocation: ResolutionInvocation, next: () => T): T {
        downstreamSyncCalls += 1;
        return next();
      },
      async interceptAsync<T>(
        _invocation: ResolutionInvocation,
        next: () => Promise<T>,
      ): Promise<T> {
        downstreamAsyncCalls += 1;
        return await next();
      },
    };

    const FlakySync = Token.create<string>("FlakySync");
    const FlakyAsync = Token.create<string>("FlakyAsync");

    await using container = new ContainerBuilder()
      .addInterceptor(retryInterceptor)
      .addInterceptor(downstreamInterceptor)
      .bind(FlakySync)
      .toFactory(() => {
        if (++syncAttempts === 1) {
          throw new Error("first-sync-fail");
        }
        return "sync-recovered";
      })
      .asTransient()
      .done()
      .bind(FlakyAsync)
      .toAsyncFactory(async () => {
        await Promise.resolve();
        if (++asyncAttempts === 1) {
          throw new Error("first-async-fail");
        }
        return "async-recovered";
      })
      .asTransient()
      .done()
      .build();

    expect(container.resolve(FlakySync)).toBe("sync-recovered");
    expect(downstreamSyncCalls).toBe(2);

    expect(await container.resolveAsync(FlakyAsync)).toBe("async-recovered");
    expect(downstreamAsyncCalls).toBe(2);
  });
});
