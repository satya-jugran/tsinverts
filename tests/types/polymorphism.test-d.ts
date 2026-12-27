import { describe, expectTypeOf, it } from "vitest";
import { ContainerBuilder, Token } from "../../src/index.js";

interface Identifiable {
  readonly id: string;
}

abstract class BaseGateway implements Identifiable {
  readonly id: string;
  constructor(id: string) {
    this.id = id;
  }
  abstract send(payload: string): void;
}

class ConcreteGateway extends BaseGateway {
  readonly region: string;
  constructor(id: string, region: string) {
    super(id);
    this.region = region;
  }
  override send(_payload: string): void {}
}

// Derived class with inherited constructor (no explicit constructor declared)
class InheritedGateway extends ConcreteGateway {
  readonly extra: boolean = true;
}

class GatewayConsumer {
  readonly gateway: BaseGateway;
  constructor(gateway: BaseGateway) {
    this.gateway = gateway;
  }
}

class StrictDerivedConsumer {
  readonly gateway: ConcreteGateway;
  constructor(gateway: ConcreteGateway) {
    this.gateway = gateway;
  }
}

const IdToken = Token.create<string>("Id");
const RegionToken = Token.create<string>("Region");
const IdentifiableToken = Token.create<Identifiable>("Identifiable");
const BaseGatewayToken = Token.create<BaseGateway>("BaseGateway");
const ConcreteGatewayToken = Token.create<ConcreteGateway>("ConcreteGateway");
const InheritedGatewayToken = Token.create<InheritedGateway>("InheritedGateway");
const ConsumerToken = Token.create<GatewayConsumer>("GatewayConsumer");
const StrictConsumerToken = Token.create<StrictDerivedConsumer>("StrictDerivedConsumer");

describe("Compile-time OOP Polymorphism: Interfaces, Abstract, Base & Derived Classes", () => {
  it("supports polymorphic toClass, inherited constructors, LSP params, and covariant toAlias", () => {
    const builder = new ContainerBuilder();

    // Concrete subclass bound to abstract class token & interface token
    builder.bind(BaseGatewayToken).toClass(ConcreteGateway, [IdToken, RegionToken]);
    builder.bind(IdentifiableToken).toClass(ConcreteGateway, [IdToken, RegionToken]);

    // Derived class with inherited constructor verifies Base/ConcreteGateway constructor params
    builder.bind(InheritedGatewayToken).toClass(InheritedGateway, [IdToken, RegionToken]);

    // LSP: Derived token satisfies constructor expecting BaseGateway
    builder.bind(ConsumerToken).toClass(GatewayConsumer, [ConcreteGatewayToken]);

    // Covariant aliases: Base/Interface -> Derived
    builder.bind(BaseGatewayToken).toAlias(ConcreteGatewayToken);
    builder.bind(IdentifiableToken).toAlias(BaseGatewayToken);

    const container = builder.build({ validateOnBuild: false });
    expectTypeOf(container.resolve(BaseGatewayToken)).toEqualTypeOf<BaseGateway>();
    expectTypeOf(container.resolve(IdentifiableToken)).toEqualTypeOf<Identifiable>();
  });

  it("rejects abstract class instantiation, contravariant aliases, and LSP violations", () => {
    const builder = new ContainerBuilder();

    // Cannot pass abstract class to toClass()
    // @ts-expect-error Abstract class cannot be constructed
    builder.bind(BaseGatewayToken).toClass(BaseGateway, [IdToken]);

    // Inherited constructor still enforces missing parameter check
    // @ts-expect-error InheritedGateway requires [string, string]
    builder.bind(InheritedGatewayToken).toClass(InheritedGateway, [IdToken]);

    // Contravariant alias rejected
    // @ts-expect-error BaseGateway is not assignable to ConcreteGateway
    builder.bind(ConcreteGatewayToken).toAlias(BaseGatewayToken);

    // Invalid lifetime / disposal modifiers on toAlias() rejected at compile time
    // @ts-expect-error AliasBindingBuilder does not expose asSingleton()
    builder.bind(BaseGatewayToken).toAlias(ConcreteGatewayToken).asSingleton();
    // @ts-expect-error AliasBindingBuilder does not expose onDispose()
    builder.bind(BaseGatewayToken).toAlias(ConcreteGatewayToken).onDispose(() => {});

    // LSP violation: BaseToken cannot satisfy constructor requiring ConcreteGateway
    // @ts-expect-error BaseGateway is not assignable to ConcreteGateway
    builder.bind(StrictConsumerToken).toClass(StrictDerivedConsumer, [BaseGatewayToken]);

    // External scope provide() rejects supertype for derived token via NoInfer<T>
    const container = builder.build({ validateOnBuild: false });
    const baseInstance = {} as BaseGateway;
    container.createScope((s) => {
      // @ts-expect-error BaseGateway is not assignable to ConcreteGateway
      s.provide(ConcreteGatewayToken, baseInstance);
    });

    // Internal cache mutators are encapsulated and inaccessible on Container / Scope
    // @ts-expect-error setCached is not part of Container public API
    container.setCached(Symbol("x"), 1);
    // @ts-expect-error trackDisposable is not part of Container public API
    container.trackDisposable({}, {});
  });
});
