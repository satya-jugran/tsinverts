import { describe, expectTypeOf, it } from "vitest";
import { ContainerBuilder, Token } from "../../src/index.js";

interface Cache {
  get(key: string): string | undefined;
}

interface Repository {
  load(id: string): string;
}

class CachingRepository implements Repository {
  readonly #inner: Repository;
  readonly #cache: Cache;

  constructor(inner: Repository, cache: Cache) {
    this.#inner = inner;
    this.#cache = cache;
  }

  load(id: string): string {
    return this.#cache.get(id) ?? this.#inner.load(id);
  }
}

class WrongDecorator {
  constructor(_wrongInner: number) {}
  load(id: string): string {
    return id;
  }
}

const HostToken = Token.create<string>("Host");
const PortToken = Token.create<number>("Port");
const CacheToken = Token.create<Cache>("Cache");
const RepoToken = Token.create<Repository>("Repository");
const PluginToken = Token.create<string>("Plugin");
const ResultToken = Token.create<string>("Result");

describe("Compile-time Tuple Factory Inference, Descriptors & Decorators", () => {
  it("infers tuple factory parameters directly from dependency descriptors", () => {
    const builder = new ContainerBuilder();

    builder.bind(ResultToken).toFactory(
      (host, port, maybeCache, plugins, getHost, getHostAsync) => {
        expectTypeOf(host).toEqualTypeOf<string>();
        expectTypeOf(port).toEqualTypeOf<number>();
        expectTypeOf(maybeCache).toEqualTypeOf<Cache | undefined>();
        expectTypeOf(plugins).toEqualTypeOf<readonly string[]>();
        expectTypeOf(getHost).toEqualTypeOf<() => string>();
        expectTypeOf(getHostAsync).toEqualTypeOf<() => Promise<string>>();
        return `${host}:${port}`;
      },
      [
        HostToken,
        PortToken,
        Token.optional(CacheToken),
        Token.many(PluginToken),
        Token.lazy(HostToken),
        Token.lazyAsync(HostToken),
      ],
    );

    builder.bind(ResultToken).toAsyncFactory(
      async (host, port) => {
        expectTypeOf(host).toEqualTypeOf<string>();
        expectTypeOf(port).toEqualTypeOf<number>();
        return `${host}:${port}`;
      },
      [HostToken, PortToken],
    );
  });

  it("verifies per-token class and factory decorators at compile time", () => {
    const builder = new ContainerBuilder();

    builder.decorate(RepoToken, CachingRepository, [CacheToken]);
    builder.decorateFactory(
      RepoToken,
      (inner, cache) => {
        expectTypeOf(inner).toEqualTypeOf<Repository>();
        expectTypeOf(cache).toEqualTypeOf<Cache>();
        return inner;
      },
      [CacheToken],
    );

    // Missing decorator extra dependency
    // @ts-expect-error Missing CacheToken
    builder.decorate(RepoToken, CachingRepository);

    // Wrong decorator extra dependency type
    // @ts-expect-error HostToken is not assignable to Cache
    builder.decorate(RepoToken, CachingRepository, [HostToken]);

    // Wrong first parameter type on decorator class
    // @ts-expect-error WrongDecorator expects number instead of Repository
    builder.decorate(RepoToken, WrongDecorator);
  });
});
