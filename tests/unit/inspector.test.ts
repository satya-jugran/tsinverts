import { describe, expect, it } from "vitest";
import { ContainerBuilder, Token } from "../../src/index.js";

describe("ContainerInspector & Mermaid Graph Export", () => {
  it("produces an accurate immutable snapshot and valid Mermaid flowchart", () => {
    const ConfigToken = Token.create<string>("Config");
    const CtxToken = Token.create<string>("ReqCtx");
    const PluginToken = Token.create<string>("Plugin");
    const OptToken = Token.create<string>("OptionalMetrics");
    const AsyncDbToken = Token.create<string>("AsyncDb");
    const ServiceToken = Token.create<string>("OrderService");

    using container = new ContainerBuilder()
      .bind(ConfigToken)
      .toValue("cfg")
      .done()
      .bindExternal(CtxToken)
      .asScoped()
      .done()
      .bindMany(PluginToken)
      .toValue("p1")
      .done()
      .bind(AsyncDbToken)
      .toAsyncFactory(async (cfg) => cfg, [ConfigToken])
      .asSingleton()
      .done()
      .bind(ServiceToken)
      .toFactory(
        (db, ctx, plugins, opt, getCfg) => `${db}${ctx}${plugins.length}${opt ?? ""}${getCfg()}`,
        [
          AsyncDbToken,
          CtxToken,
          Token.many(PluginToken),
          Token.optional(OptToken),
          Token.lazy(ConfigToken),
        ],
      )
      .asScoped()
      .done()
      .decorateFactory(ServiceToken, (inner) => inner)
      .build();

    const snapshot = container.inspect();
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(snapshot.nodes).toHaveLength(5);

    const svcNode = snapshot.nodes.find((n) => n.tokenName === "OrderService");
    expect(svcNode).toBeDefined();
    expect(svcNode?.lifetime).toBe("scoped");
    expect(svcNode?.isAsync).toBe(true);
    expect(svcNode?.decoratorCount).toBe(1);
    expect(svcNode?.dependencies.map((d) => d.kind)).toEqual([
      "required",
      "required",
      "many",
      "optional",
      "lazy",
    ]);

    const mermaid = snapshot.toMermaid();
    expect(mermaid).toContain("flowchart LR");
    expect(mermaid).toContain("OrderService (scoped, async, decorated x1)");
    expect(mermaid).toContain("ReqCtx (scoped, external)");
    expect(mermaid).toContain("OptionalMetrics (unbound)");
    expect(mermaid).toContain("-->|many|");
    expect(mermaid).toContain("-.->|optional|");
    expect(mermaid).toContain("-.->|lazy|");
  });

  it("distinguishes identically named tokens by Token.id, connects many-edges to all siblings, and renders lazy-async", () => {
    const ConfigA = Token.create<string>("Config");
    const ConfigB = Token.create<string>("Config");
    const PluginToken = Token.create<string>("Plugin");
    const AsyncTarget = Token.create<string>("AsyncTarget");
    const RootToken = Token.create<string>("Root");

    using container = new ContainerBuilder()
      .bind(ConfigA)
      .toValue("a")
      .done()
      .bind(ConfigB)
      .toValue("b")
      .done()
      .bindMany(PluginToken)
      .toValue("p1")
      .done()
      .bindMany(PluginToken)
      .toValue("p2")
      .done()
      .bind(AsyncTarget)
      .toAsyncFactory(async () => "async")
      .asSingleton()
      .done()
      .bind(RootToken)
      .toFactory(
        (a, b, plugins, _getAsync) => `${a}${b}${plugins.length}`,
        [ConfigA, ConfigB, Token.many(PluginToken), Token.lazyAsync(AsyncTarget)],
      )
      .asSingleton()
      .done()
      .build();

    const mermaid = container.inspect().toMermaid();
    // ConfigA is n0, ConfigB is n1 -> Root (n5) connects to BOTH n0 and n1
    expect(mermaid).toContain("n5 --> n0");
    expect(mermaid).toContain("n5 --> n1");
    // PluginToken has two multi-binding nodes n2 and n3 -> Root connects to BOTH
    expect(mermaid).toContain("n5 -->|many| n2");
    expect(mermaid).toContain("n5 -->|many| n3");
    // lazy-async renders cleanly
    expect(mermaid).toContain("n5 -.->|lazy-async| n4");
  });
});
