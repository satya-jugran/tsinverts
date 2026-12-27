import type { ContainerBuilder } from "./container-builder.js";

/**
 * Abstract base class for modular, domain-oriented service registration.
 *
 * Group bindings by bounded context or architectural layer and compose them
 * cleanly into a {@link ContainerBuilder} via `registerModule()`.
 *
 * @example
 * ```ts
 * export class UserModule extends ServiceModule {
 *   override configure(builder: ContainerBuilder): void {
 *     builder.bind(UserServiceToken).toClass(UserService, [UserRepoToken]).asScoped();
 *   }
 * }
 * ```
 */
export abstract class ServiceModule {
  /**
   * Registers this module's bindings, decorators, external slots, or sub-modules
   * onto `builder`.
   */
  abstract configure(builder: ContainerBuilder): void;
}
