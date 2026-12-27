import { describe, expect, it } from "vitest";
import { ContainerBuilder, Token } from "../../src/index.js";

interface RequestCtx {
  readonly id: string;
}

class DbTransaction implements AsyncDisposable {
  readonly requestId: string;
  readonly #events: string[];

  constructor(requestId: string, events: string[]) {
    this.requestId = requestId;
    this.#events = events;
    this.#events.push(`tx:open:${requestId}`);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await Promise.resolve();
    this.#events.push(`tx:close:${this.requestId}`);
  }
}

describe("Integration: Concurrent Async Request Scopes & Nested Transactions", () => {
  it("isolates concurrent request scopes and cleans up nested transaction scopes cleanly", async () => {
    const events: string[] = [];

    const PoolToken = Token.create<{ readonly ready: true }>("Pool");
    const ReqCtxToken = Token.create<RequestCtx>("ReqCtx");
    const TxToken = Token.create<DbTransaction>("DbTransaction");
    const HandlerToken = Token.create<string>("Handler");

    await using container = new ContainerBuilder()
      .bind(PoolToken)
      .toAsyncFactory(async () => {
        await new Promise((r) => setTimeout(r, 10));
        events.push("pool:connected");
        return { ready: true as const };
      })
      .asSingleton()
      .onDispose(async () => {
        await Promise.resolve();
        events.push("pool:closed");
      })
      .done()
      .bindExternal(ReqCtxToken)
      .asScoped()
      .done()
      .bind(TxToken)
      .toFactory((ctx) => new DbTransaction(ctx.id, events), [ReqCtxToken])
      .asScoped()
      .done()
      .bind(HandlerToken)
      .toFactory((_pool, tx) => `handled:${tx.requestId}`, [PoolToken, TxToken])
      .asScoped()
      .done()
      .build();

    await container.initializeAsync();

    const handle = async (id: string): Promise<string> => {
      await using reqScope = container.createScope((s) => {
        s.provide(ReqCtxToken, { id });
      });
      // Nested child transaction scope left open to verify parent cascade
      const txScope = reqScope.createScope();
      return await txScope.resolveAsync(HandlerToken);
    };

    const [r1, r2] = await Promise.all([handle("r1"), handle("r2")]);
    expect(r1).toBe("handled:r1");
    expect(r2).toBe("handled:r2");
    expect(events.filter((e) => e === "pool:connected")).toHaveLength(1);
    expect(events).toContain("tx:close:r1");
    expect(events).toContain("tx:close:r2");
  });
});
