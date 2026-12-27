# Testing Guide

Because `tsinverts` keeps your domain classes free of framework imports, unit tests and integration tests remain simple and fast.

## 1. Pure Unit Tests (No Container Needed)

Domain classes have standard constructors—instantiate them directly with fakes or mocks in unit tests:

```ts
const svc = new OrderService(new FakePaymentGateway(), { requestId: "r1", userId: "u1" }, [], fakeLogger);
expect(await svc.placeOrder(500)).toBe("fake_500");
```

## 2. Integration Tests with `ContainerBuilder.override()`

Reuse your real production `ServiceModule`s and swap only infrastructure adapters at the boundary:

```ts
const fakeMailer = new FakeMailer();

await using container = new ContainerBuilder()
  .registerModule(new CoreModule(testConfig))
  .registerModule(new BillingModule())
  .override(MailerToken)
  .toValue(fakeMailer)
  .done()
  .build();

await using scope = container.createScope((s) => {
  s.provide(RequestContextToken, { requestId: "test-1", userId: "u-1" });
});

const svc = scope.resolve(WelcomeServiceToken);
await svc.welcome("ada@example.com");
expect(fakeMailer.sent).toEqual(["ada@example.com"]);
```

`override(token)` cleanly replaces any existing single, multi, or external binding and clears prior decorators registered on that token.

## 3. Verifying Your Composition Root Graph

Add a single smoke test asserting that your full production modules pass static graph validation—catching missing bindings, cycles, and captive dependencies in CI:

```ts
it("validates the production composition root", () => {
  const report = createProductionBuilder(testConfig).validate();
  expect(report.valid).toBe(true);
  expect(report.issues).toEqual([]);
});
```

## 4. Testing Disposal & Resource Leaks

Wrap test containers and scopes in `using` / `await using` so leaked connections or async disposers fail tests immediately.
