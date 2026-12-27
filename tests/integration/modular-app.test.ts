import { describe, expect, it } from "vitest";
import { ContainerBuilder, ServiceModule, Token } from "../../src/index.js";

// Pure domain layer — zero inverts imports in real apps
interface Logger {
  info(msg: string): void;
  readonly entries: readonly string[];
}

interface AuditHook {
  onOrderPlaced(receiptId: string): void;
}

interface RequestContext {
  readonly requestId: string;
  readonly userId: string;
}

abstract class PaymentGateway {
  abstract charge(amountCents: number): Promise<string>;
}

class MemoryLogger implements Logger {
  readonly #entries: string[] = [];
  get entries(): readonly string[] {
    return this.#entries;
  }
  info(msg: string): void {
    this.#entries.push(msg);
  }
}

class StripePaymentGateway extends PaymentGateway implements AsyncDisposable {
  readonly #apiKey: string;
  readonly #log: string[];

  constructor(apiKey: string, log: string[]) {
    super();
    this.#apiKey = apiKey;
    this.#log = log;
  }

  override async charge(amountCents: number): Promise<string> {
    await Promise.resolve();
    return `stripe_${this.#apiKey.slice(0, 4)}_${amountCents}`;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await Promise.resolve();
    this.#log.push("stripe:disposed");
  }
}

class LoggingPaymentGateway extends PaymentGateway {
  readonly #inner: PaymentGateway;
  readonly #logger: Logger;

  constructor(inner: PaymentGateway, logger: Logger) {
    super();
    this.#inner = inner;
    this.#logger = logger;
  }

  override async charge(amountCents: number): Promise<string> {
    this.#logger.info(`charge:${amountCents}`);
    return await this.#inner.charge(amountCents);
  }
}

class RecordingHook implements AuditHook {
  readonly #name: string;
  readonly #logger: Logger;
  constructor(name: string, logger: Logger) {
    this.#name = name;
    this.#logger = logger;
  }
  onOrderPlaced(receiptId: string): void {
    this.#logger.info(`hook:${this.#name}:${receiptId}`);
  }
}

class OrderService {
  readonly #payments: PaymentGateway;
  readonly #ctx: RequestContext;
  readonly #hooks: readonly AuditHook[];
  readonly #logger: Logger;

  constructor(
    payments: PaymentGateway,
    ctx: RequestContext,
    hooks: readonly AuditHook[],
    logger: Logger,
  ) {
    this.#payments = payments;
    this.#ctx = ctx;
    this.#hooks = hooks;
    this.#logger = logger;
  }

  async placeOrder(amountCents: number): Promise<string> {
    this.#logger.info(`order:${this.#ctx.requestId}:${this.#ctx.userId}`);
    const receipt = await this.#payments.charge(amountCents);
    for (const hook of this.#hooks) {
      hook.onOrderPlaced(receipt);
    }
    return receipt;
  }
}

// Tokens
const ConfigToken = Token.create<{ readonly stripeApiKey: string }>("AppConfig");
const LifecycleLogToken = Token.create<string[]>("LifecycleLog");
const LoggerToken = Token.create<Logger>("Logger");
const RequestContextToken = Token.create<RequestContext>("RequestContext");
const StripeGatewayToken = Token.create<StripePaymentGateway>("StripePaymentGateway");
const PaymentGatewayToken = Token.create<PaymentGateway>("PaymentGateway");
const AuditHookToken = Token.create<AuditHook>("AuditHook");
const OrderServiceToken = Token.create<OrderService>("OrderService");

class CoreModule extends ServiceModule {
  readonly #apiKey: string;
  readonly #lifecycleLog: string[];

  constructor(apiKey: string, lifecycleLog: string[]) {
    super();
    this.#apiKey = apiKey;
    this.#lifecycleLog = lifecycleLog;
  }

  override configure(builder: ContainerBuilder): void {
    builder.bind(ConfigToken).toValue({ stripeApiKey: this.#apiKey });
    builder.bind(LifecycleLogToken).toValue(this.#lifecycleLog);
    builder.bind(LoggerToken).toClass(MemoryLogger).asSingleton();
  }
}

class BillingModule extends ServiceModule {
  override configure(builder: ContainerBuilder): void {
    builder.bindExternal(RequestContextToken).asScoped();

    builder
      .bind(StripeGatewayToken)
      .toFactory(
        (cfg, log) => new StripePaymentGateway(cfg.stripeApiKey, log),
        [ConfigToken, LifecycleLogToken],
      )
      .asSingleton();

    builder.bind(PaymentGatewayToken).toAlias(StripeGatewayToken);
    builder.decorate(PaymentGatewayToken, LoggingPaymentGateway, [LoggerToken]);

    builder
      .bindMany(AuditHookToken)
      .toFactory((logger) => new RecordingHook("metrics", logger), [LoggerToken])
      .asSingleton();
    builder
      .bindMany(AuditHookToken)
      .toFactory((logger) => new RecordingHook("webhook", logger), [LoggerToken])
      .asSingleton();

    builder
      .bind(OrderServiceToken)
      .toClass(OrderService, [
        PaymentGatewayToken,
        RequestContextToken,
        Token.many(AuditHookToken),
        LoggerToken,
      ])
      .asScoped();
  }
}

describe("Integration: Modular Pure-OOP Application", () => {
  it("composes modules, interfaces, abstract/derived classes, covariant aliases, decorators, multi-bindings, and async disposal", async () => {
    const lifecycleLog: string[] = [];

    const container = new ContainerBuilder()
      .registerModule(new CoreModule("sk_live_9999", lifecycleLog))
      .registerModule(new BillingModule())
      .build();

    let receipt: string;
    {
      await using scope = container.createScope((s) => {
        s.provide(RequestContextToken, { requestId: "req-100", userId: "u-7" });
      });

      const orderService = scope.resolve(OrderServiceToken);
      receipt = await orderService.placeOrder(2500);
    }

    expect(receipt).toBe("stripe_sk_l_2500");
    expect(container.resolve(LoggerToken).entries).toEqual([
      "order:req-100:u-7",
      "charge:2500",
      "hook:metrics:stripe_sk_l_2500",
      "hook:webhook:stripe_sk_l_2500",
    ]);

    // Singleton gateway is still alive until container disposal
    expect(lifecycleLog).toEqual([]);
    await container.disposeAsync();
    expect(lifecycleLog).toEqual(["stripe:disposed"]);
  });
});
