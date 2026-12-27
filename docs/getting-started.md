# Getting Started

`tsinverts` is a zero-dependency, pure-ESM Dependency Injection library engineered for TypeScript 7. It requires **no decorators**, **no `emitDecoratorMetadata`**, and **no `reflect-metadata`**.

## Installation

Install `tsinverts` with whichever package manager your project uses:

```bash
npm install tsinverts
pnpm add tsinverts
yarn add tsinverts
bun add tsinverts
```

Deno consumers can import directly via `npm:tsinverts`.

## TypeScript 7 Configuration

`tsinverts` works out of the box with TypeScript 7's strict defaults, including `erasableSyntaxOnly` and `isolatedDeclarations`:

```json
{
  "compilerOptions": {
    "target": "ES2024",
    "lib": ["ES2024", "ESNext.Disposable"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "erasableSyntaxOnly": true
  }
}
```

## Your First Composition Root

1. **Write plain domain classes** without importing `tsinverts`:

```ts
export interface Greeter {
  greet(name: string): string;
}

export class FormalGreeter implements Greeter {
  readonly #prefix: string;

  constructor(prefix: string) {
    this.#prefix = prefix;
  }

  greet(name: string): string {
    return `${this.#prefix}, ${name}.`;
  }
}
```

2. **Declare typed tokens** at your composition root:

```ts
import { Token } from "tsinverts";
import type { Greeter } from "./greeter.js";

export const PrefixToken = Token.create<string>("GreetingPrefix");
export const GreeterToken = Token.create<Greeter>("Greeter");
```

3. **Register, validate, and resolve**:

```ts
import { ContainerBuilder } from "tsinverts";
import { FormalGreeter } from "./greeter.js";
import { GreeterToken, PrefixToken } from "./tokens.js";

using container = new ContainerBuilder()
  .bind(PrefixToken)
  .toValue("Good evening")
  .done()
  .bind(GreeterToken)
  .toClass(FormalGreeter, [PrefixToken])
  .asSingleton()
  .done()
  .build();

console.log(container.resolve(GreeterToken).greet("Ada"));
// "Good evening, Ada."
```

Calling `.build()` freezes the binding registry and eagerly validates the dependency graph for missing bindings, cycles, and captive dependencies before your application handles its first request.

## Next Steps

- Learn about tokens, providers, OOP polymorphism, and modules in [Core Concepts](./core-concepts.md).
- Understand lifetimes and deterministic resource cleanup in [Lifecycles & Disposal](./lifecycles-and-disposal.md).
