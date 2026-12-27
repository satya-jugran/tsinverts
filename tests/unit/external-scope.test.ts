import { describe, expect, it } from "vitest";
import {
  ContainerBuilder,
  ExternalBindingNotProvidedError,
  InvalidBindingError,
  Token,
} from "../../src/index.js";

interface RequestContext {
  readonly requestId: string;
}

class RequestHandler {
  readonly ctx: RequestContext;
  readonly optionalTrace: string | undefined;

  constructor(ctx: RequestContext, optionalTrace?: string) {
    this.ctx = ctx;
    this.optionalTrace = optionalTrace;
  }
}

describe("Per-Scope External Bindings (bindExternal + ScopeConfigurator)", () => {
  it("provides scoped runtime values, inherits across child scopes, and allows child shadowing", async () => {
    const CtxToken = Token.create<RequestContext>("RequestContext");
    const TraceToken = Token.create<string>("Trace");
    const HandlerToken = Token.create<RequestHandler>("RequestHandler");

    await using container = new ContainerBuilder()
      .bindExternal(CtxToken)
      .asScoped()
      .done()
      .bindExternal(TraceToken)
      .asScoped()
      .done()
      .bind(HandlerToken)
      .toClass(RequestHandler, [CtxToken, Token.optional(TraceToken)])
      .asScoped()
      .done()
      .build();

    await using parentScope = container.createScope((s) => {
      s.provide(CtxToken, { requestId: "req-1" });
    });

    const parentHandler = parentScope.resolve(HandlerToken);
    expect(parentHandler.ctx.requestId).toBe("req-1");
    expect(parentHandler.optionalTrace).toBeUndefined();
    expect(parentScope.has(CtxToken)).toBe(true);
    expect(parentScope.has(TraceToken)).toBe(false);
    expect(parentScope.resolveOptional(TraceToken)).toBeUndefined();

    // Child inherits parent's CtxToken and adds TraceToken
    await using childScope = parentScope.createScope((s) => {
      s.provide(TraceToken, "trace-xyz");
    });

    expect(childScope.has(CtxToken)).toBe(true);
    expect(childScope.has(TraceToken)).toBe(true);
    const childHandler = childScope.resolve(HandlerToken);
    expect(childHandler.ctx.requestId).toBe("req-1");
    expect(childHandler.optionalTrace).toBe("trace-xyz");

    // Sibling child can shadow CtxToken independently
    await using shadowScope = parentScope.createScope((s) => {
      s.provide(CtxToken, { requestId: "req-shadow" });
    });
    expect(shadowScope.resolve(HandlerToken).ctx.requestId).toBe("req-shadow");
    expect(parentScope.resolve(HandlerToken).ctx.requestId).toBe("req-1");
  });

  it("throws ExternalBindingNotProvidedError when missing and InvalidBindingError when providing a non-external token", () => {
    const CtxToken = Token.create<RequestContext>("RequestContext");
    const NormalToken = Token.create<string>("Normal");

    using container = new ContainerBuilder()
      .bindExternal(CtxToken)
      .asScoped()
      .done()
      .bind(NormalToken)
      .toValue("static")
      .done()
      .build();

    using scope = container.createScope();
    expect(scope.has(CtxToken)).toBe(false);
    expect(scope.has(NormalToken)).toBe(true);
    expect(() => scope.resolve(CtxToken)).toThrow(ExternalBindingNotProvidedError);

    expect(() =>
      container.createScope((s) => {
        s.provide(NormalToken, "illegal");
      }),
    ).toThrow(InvalidBindingError);
  });

  it("supports root singleton external values and optional ownership disposal", async () => {
    const disposed: string[] = [];
    const EnvToken = Token.create<{ readonly env: string }>("Env");

    const container = new ContainerBuilder()
      .bindExternal(EnvToken)
      .asSingleton()
      .onDispose((e) => {
        disposed.push(e.env);
      })
      .done()
      .build({
        configureRoot: (s) => {
          s.provide(EnvToken, { env: "prod" });
        },
      });

    expect(container.resolve(EnvToken).env).toBe("prod");
    await container.disposeAsync();
    expect(disposed).toEqual(["prod"]);
  });
});
