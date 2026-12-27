import { ContainerBuilder, Token } from "tsinverts";

interface RequestContext {
  readonly requestId: string;
  readonly userId: string;
}

class DbConnectionPool {
  readonly endpoint: string;
  constructor(endpoint: string) {
    this.endpoint = endpoint;
  }
  async close(): Promise<void> {
    await Promise.resolve();
    console.log(`[POOL] Closed ${this.endpoint}`);
  }
}

class UnitOfWork implements AsyncDisposable {
  readonly #ctx: RequestContext;
  readonly #pool: DbConnectionPool;

  constructor(ctx: RequestContext, pool: DbConnectionPool) {
    this.#ctx = ctx;
    this.#pool = pool;
    console.log(`[UOW] Opened for ${ctx.requestId} on ${pool.endpoint}`);
  }

  describe(): string {
    return `uow(${this.#ctx.requestId}:${this.#ctx.userId}@${this.#pool.endpoint})`;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await Promise.resolve();
    console.log(`[UOW] Committed & closed for ${this.#ctx.requestId}`);
  }
}

const PoolToken = Token.create<DbConnectionPool>("DbConnectionPool");
const RequestContextToken = Token.create<RequestContext>("RequestContext");
const UnitOfWorkToken = Token.create<UnitOfWork>("UnitOfWork");

async function main(): Promise<void> {
  await using container = new ContainerBuilder()
    .bind(PoolToken)
    .toAsyncFactory(async () => {
      await Promise.resolve();
      return new DbConnectionPool("postgres://localhost/app");
    })
    .asSingleton()
    .onDispose((pool) => pool.close())
    .done()
    .bindExternal(RequestContextToken)
    .asScoped()
    .done()
    .bind(UnitOfWorkToken)
    .toClass(UnitOfWork, [RequestContextToken, PoolToken])
    .asScoped()
    .done()
    .build();

  // Warm up async singletons before accepting requests
  await container.initializeAsync();

  const handleRequest = async (requestId: string, userId: string): Promise<string> => {
    await using requestScope = container.createScope((s) => {
      s.provide(RequestContextToken, { requestId, userId });
    });

    const uow = await requestScope.resolveAsync(UnitOfWorkToken);
    return uow.describe();
  };

  const results = await Promise.all([
    handleRequest("req-1", "alice"),
    handleRequest("req-2", "bob"),
  ]);

  console.log("Handled:", results);
}

await main();
