import { describe, expectTypeOf, it } from "vitest";
import { ContainerBuilder, ScopeFactoryToken, Token, type ScopeFactory } from "../../src/index.js";

interface Repo {
  find(id: string): string;
}

interface Logger {
  info(msg: string): void;
}

class UserService {
  readonly repo: Repo;
  readonly logger: Logger;
  readonly optionalTag: string | undefined;

  constructor(repo: Repo, logger: Logger, optionalTag?: string) {
    this.repo = repo;
    this.logger = logger;
    this.optionalTag = optionalTag;
  }
}

class NoArgService {
  readonly ok: true = true;
}

const RepoToken = Token.create<Repo>("Repo");
const LoggerToken = Token.create<Logger>("Logger");
const TagToken = Token.create<string>("Tag");
const NumberToken = Token.create<number>("Num");
const UserServiceToken = Token.create<UserService>("UserService");
const NoArgToken = Token.create<NoArgService>("NoArg");

describe("Compile-time Token & Class Constructor Type Safety", () => {
  it("accepts exact matching constructor dependencies and optional params", () => {
    const builder = new ContainerBuilder();
    builder.bind(NoArgToken).toClass(NoArgService);
    builder.bind(NoArgToken).toClass(NoArgService, []);
    builder.bind(UserServiceToken).toClass(UserService, [RepoToken, LoggerToken]);
    builder
      .bind(UserServiceToken)
      .toClass(UserService, [RepoToken, LoggerToken, Token.optional(TagToken)]);
    builder.bind(UserServiceToken).toClass(UserService, [RepoToken, LoggerToken, TagToken]);

    const container = builder.build({ validateOnBuild: false });
    expectTypeOf(container.resolve(UserServiceToken)).toEqualTypeOf<UserService>();
    expectTypeOf(container.resolveAsync(UserServiceToken)).toEqualTypeOf<Promise<UserService>>();
    expectTypeOf(container.resolveOptional(UserServiceToken)).toEqualTypeOf<
      UserService | undefined
    >();
    expectTypeOf(container.resolveMany(UserServiceToken)).toEqualTypeOf<readonly UserService[]>();
  });

  it("rejects missing, swapped, wrong-type, extra, or optional-for-required constructor tokens", () => {
    const builder = new ContainerBuilder();

    // Missing required parameter
    // @ts-expect-error Missing LoggerToken
    builder.bind(UserServiceToken).toClass(UserService, [RepoToken]);

    // Swapped parameter order
    // @ts-expect-error Swapped Repo and Logger
    builder.bind(UserServiceToken).toClass(UserService, [LoggerToken, RepoToken]);

    // Wrong token type
    // @ts-expect-error NumberToken is not assignable to Logger
    builder.bind(UserServiceToken).toClass(UserService, [RepoToken, NumberToken]);

    // Extra unused token
    // @ts-expect-error Too many arguments
    builder.bind(UserServiceToken).toClass(UserService, [RepoToken, LoggerToken, TagToken, NumberToken]);

    // Optional descriptor for a required parameter
    // @ts-expect-error Repo | undefined is not assignable to Repo
    builder.bind(UserServiceToken).toClass(UserService, [Token.optional(RepoToken), LoggerToken]);

    // Extra token on zero-arg class
    // @ts-expect-error NoArgService takes 0 arguments
    builder.bind(NoArgToken).toClass(NoArgService, [TagToken]);
  });

  it("enforces compile-time types on ScopeFactoryToken, tryBind, tryBindExternal, and tryProvide", () => {
    const builder = new ContainerBuilder();
    builder.tryBind(UserServiceToken).toClass(UserService, [RepoToken, LoggerToken]).asScoped();
    builder.tryBindExternal(TagToken).asScoped();

    // @ts-expect-error Wrong dependency type on tryBind
    builder.tryBind(UserServiceToken).toClass(UserService, [NumberToken, LoggerToken]);

    const container = builder.build({ validateOnBuild: false });
    expectTypeOf(container.resolve(ScopeFactoryToken)).toEqualTypeOf<ScopeFactory>();

    container.createScope((s) => {
      expectTypeOf(s.hasExternal(TagToken)).toEqualTypeOf<boolean>();
      expectTypeOf(s.tryProvide(TagToken, "ok")).toEqualTypeOf<boolean>();
      // @ts-expect-error NoInfer<T> rejects number for Token<string>
      s.tryProvide(TagToken, 123);
    });
  });
});
