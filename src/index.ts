// Core primitives, descriptors & types
export { Lifetime, type LifetimeValue } from "./core/lifetime.js";
export {
  LazyAsyncDependency,
  LazyDependency,
  ManyDependency,
  OptionalDependency,
  Token,
  type AnyDependencyDescriptor,
  type DependencyDescriptor,
} from "./core/token.js";
export type {
  BuildOptions,
  ConcreteConstructor,
  ContainerGraphSnapshot,
  DecoratorConstructor,
  DependencyTupleFor,
  DisposeHook,
  GraphEdgeSnapshot,
  GraphNodeSnapshot,
  ResolveTuple,
  ServiceResolver,
  TailTuple,
  UnwrapDependency,
} from "./core/types.js";

// Structured DiError hierarchy
export {
  AsyncDisposalRequiredError,
  AsyncResolutionRequiredError,
  BindingNotFoundError,
  CaptiveDependencyError,
  CircularDependencyError,
  ContainerValidationError,
  DiError,
  DisposedScopeError,
  DuplicateBindingError,
  ExternalBindingNotProvidedError,
  InvalidBindingError,
  ScopedResolutionError,
} from "./core/errors.js";

// Providers & Strategies
export { AliasProvider } from "./providers/alias-provider.js";
export { ClassProvider } from "./providers/class-provider.js";
export { DecoratorProvider } from "./providers/decorator-provider.js";
export { ExternalProvider } from "./providers/external-provider.js";
export {
  AsyncDynamicFactoryProvider,
  AsyncFactoryProvider,
  DynamicFactoryProvider,
  FactoryProvider,
} from "./providers/factory-provider.js";
export {
  ProviderStrategy,
  type ProviderKind,
  type ProviderResolutionContext,
} from "./providers/provider-strategy.js";
export { ValueProvider } from "./providers/value-provider.js";

// Lifecycle & Disposal
export { isAsyncDisposable, isPromiseLike, isSyncDisposable } from "./lifecycle/disposable.js";
export {
  DisposalTracker,
  disposeResourcesLifoAsync,
  disposeResourcesLifoSync,
  type TrackedResource,
} from "./lifecycle/disposal-tracker.js";
export {
  LIFETIME_MANAGERS,
  LifetimeManager,
  ScopedLifetime,
  SingletonLifetime,
  TransientLifetime,
  type AsyncCreationResult,
  type CacheLookupResult,
  type LifetimeStorageContext,
} from "./lifecycle/lifetime-manager.js";

// Registration & Modular Composition
export { BindingDefinition, type BindingDefinitionInit } from "./registration/binding.js";
export {
  AliasBindingBuilder,
  BindingBuilder,
  ConfiguredBindingBuilder,
  ExternalBindingBuilder,
} from "./registration/binding-builder.js";
export { BindingRegistry } from "./registration/binding-registry.js";
export { ContainerBuilder, type ContainerBuildOptions } from "./registration/container-builder.js";
export { ServiceModule } from "./registration/service-module.js";

// Resolution, Scopes & Interception
export { Container } from "./resolution/container.js";
export {
  runAsyncInterceptors,
  runSyncInterceptors,
  type ResolutionInterceptor,
  type ResolutionInvocation,
} from "./resolution/interceptor.js";
export { ResolutionContext } from "./resolution/resolution-context.js";
export { Scope, type ScopeConfigureCallback } from "./resolution/scope.js";
export { ScopeConfigurator } from "./resolution/scope-configurator.js";
export { ScopeFactoryToken, type ScopeFactory } from "./resolution/scope-factory.js";

// Diagnostics & Graph Validation
export {
  DependencyGraphValidator,
  type ValidationReport,
} from "./diagnostics/graph-validator.js";
export { ContainerInspector } from "./diagnostics/inspector.js";
