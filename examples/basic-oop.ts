import { ContainerBuilder, ServiceModule, Token } from "tsinverts";

// --- Domain Layer (zero tsinverts imports in real apps) ---

interface Logger {
  info(message: string): void;
}

interface AuditHook {
  onCharged(receiptId: string): void;
}

abstract class PaymentGateway {
  abstract charge(amountCents: number): Promise<string>;
}

class ConsoleLogger implements Logger {
  info(message: string): void {
    console.log(`[INFO] ${message}`);
  }
}

class StripePaymentGateway extends PaymentGateway implements AsyncDisposable {
  readonly #apiKey: string;

  constructor(apiKey: string) {
    super();
    this.#apiKey = apiKey;
  }

  override async charge(amountCents: number): Promise<string> {
    return `stripe_${this.#apiKey.slice(0, 4)}_${amountCents}`;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await Promise.resolve();
    console.log("[DISPOSE] StripePaymentGateway closed");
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
    this.#logger.info(`Charging ${amountCents} cents`);
    return await this.#inner.charge(amountCents);
  }
}

class MetricsHook implements AuditHook {
  readonly #logger: Logger;
  constructor(logger: Logger) {
    this.#logger = logger;
  }
  onCharged(receiptId: string): void {
    this.#logger.info(`Recorded metric for ${receiptId}`);
  }
}

class CheckoutService {
  readonly #gateway: PaymentGateway;
  readonly #hooks: readonly AuditHook[];
  readonly #logger: Logger;

  constructor(gateway: PaymentGateway, hooks: readonly AuditHook[], logger: Logger) {
    this.#gateway = gateway;
    this.#hooks = hooks;
    this.#logger = logger;
  }

  async checkout(amountCents: number): Promise<string> {
    const receipt = await this.#gateway.charge(amountCents);
    for (const hook of this.#hooks) {
      hook.onCharged(receipt);
    }
    this.#logger.info(`Checkout complete: ${receipt}`);
    return receipt;
  }
}

// --- Composition Root ---

const ApiKeyToken = Token.create<string>("StripeApiKey");
const LoggerToken = Token.create<Logger>("Logger");
const StripeToken = Token.create<StripePaymentGateway>("StripePaymentGateway");
const GatewayToken = Token.create<PaymentGateway>("PaymentGateway");
const AuditHookToken = Token.create<AuditHook>("AuditHook");
const CheckoutToken = Token.create<CheckoutService>("CheckoutService");

class CheckoutModule extends ServiceModule {
  override configure(builder: ContainerBuilder): void {
    builder.bind(LoggerToken).toClass(ConsoleLogger).asSingleton();

    builder
      .bind(StripeToken)
      .toFactory((apiKey) => new StripePaymentGateway(apiKey), [ApiKeyToken])
      .asSingleton();

    // Covariant alias exposing concrete singleton via abstract base class token
    builder.bind(GatewayToken).toAlias(StripeToken);
    builder.decorate(GatewayToken, LoggingPaymentGateway, [LoggerToken]);

    builder.bindMany(AuditHookToken).toClass(MetricsHook, [LoggerToken]).asSingleton();

    builder
      .bind(CheckoutToken)
      .toClass(CheckoutService, [GatewayToken, Token.many(AuditHookToken), LoggerToken])
      .asScoped();
  }
}

async function main(): Promise<void> {
  await using container = new ContainerBuilder()
    .bind(ApiKeyToken)
    .toValue("sk_demo_9999")
    .done()
    .registerModule(new CheckoutModule())
    .build();

  console.log("--- Dependency Graph (Mermaid) ---");
  console.log(container.inspect().toMermaid());
  console.log("----------------------------------");

  await using scope = container.createScope();
  const receipt = await scope.resolve(CheckoutToken).checkout(4999);
  console.log(`Receipt: ${receipt}`);
}

await main();
