import { describe, expect, it } from "vitest";
import { ContainerBuilder, ServiceModule, Token } from "../../src/index.js";

interface Mailer {
  send(to: string): string;
}

class SmtpMailer implements Mailer {
  send(to: string): string {
    return `smtp:${to}`;
  }
}

class LoggingMailer implements Mailer {
  readonly #inner: Mailer;
  constructor(inner: Mailer) {
    this.#inner = inner;
  }
  send(to: string): string {
    return `logged(${this.#inner.send(to)})`;
  }
}

class FakeMailer implements Mailer {
  readonly sent: string[] = [];
  send(to: string): string {
    this.sent.push(to);
    return `fake:${to}`;
  }
}

class WelcomeService {
  readonly #mailer: Mailer;
  constructor(mailer: Mailer) {
    this.#mailer = mailer;
  }
  welcome(email: string): string {
    return this.#mailer.send(email);
  }
}

const MailerToken = Token.create<Mailer>("Mailer");
const WelcomeToken = Token.create<WelcomeService>("WelcomeService");

class AppModule extends ServiceModule {
  override configure(builder: ContainerBuilder): void {
    builder.bind(MailerToken).toClass(SmtpMailer).asSingleton();
    builder.decorate(MailerToken, LoggingMailer);
    builder.bind(WelcomeToken).toClass(WelcomeService, [MailerToken]).asScoped();
  }
}

describe("Integration: Test Harness Overrides", () => {
  it("replaces decorated production bindings cleanly via ContainerBuilder.override()", () => {
    const fake = new FakeMailer();

    using container = new ContainerBuilder()
      .registerModule(new AppModule())
      .override(MailerToken)
      .toValue(fake)
      .done()
      .build();

    using scope = container.createScope();
    const result = scope.resolve(WelcomeToken).welcome("alice@example.com");

    expect(result).toBe("fake:alice@example.com");
    expect(fake.sent).toEqual(["alice@example.com"]);
  });
});
