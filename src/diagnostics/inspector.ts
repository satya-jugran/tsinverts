import type {
  ContainerGraphSnapshot,
  GraphEdgeSnapshot,
  GraphNodeSnapshot,
} from "../core/types.js";
import type { BindingRegistry } from "../registration/binding-registry.js";
import { ScopeFactoryToken } from "../resolution/scope-factory.js";

interface InternalEdgeMeta {
  readonly targetTokenId: symbol;
  readonly targetTokenName: string;
  readonly kind: GraphEdgeSnapshot["kind"];
}

interface InternalNodeMeta {
  readonly tokenId: symbol;
  readonly snapshot: GraphNodeSnapshot;
  readonly edges: readonly InternalEdgeMeta[];
}

/**
 * Produces diagnostic graph snapshots and Mermaid diagrams from a compiled
 * {@link BindingRegistry}.
 */
export class ContainerInspector {
  /**
   * Builds an immutable {@link ContainerGraphSnapshot} describing all registered
   * services, their lifetimes, decorators, async requirements, and dependency edges.
   */
  static inspect(registry: BindingRegistry): ContainerGraphSnapshot {
    const internalNodes: InternalNodeMeta[] = [];
    const publicNodes: GraphNodeSnapshot[] = [];

    for (const binding of registry.getAllBindings()) {
      const publicEdges: GraphEdgeSnapshot[] = [];
      const internalEdges: InternalEdgeMeta[] = [];

      for (const dep of binding.provider.dependencies) {
        publicEdges.push(
          Object.freeze({
            targetTokenName: dep.token.name,
            kind: dep.kind,
          }),
        );
        internalEdges.push({
          targetTokenId: dep.token.id,
          targetTokenName: dep.token.name,
          kind: dep.kind,
        });
      }

      const snapshot: GraphNodeSnapshot = Object.freeze({
        tokenName: binding.token.name,
        lifetime: binding.lifetime,
        providerKind: binding.provider.kind,
        isAsync: binding.provider.isAsync || registry.requiresAsync(binding.token),
        isMulti: binding.isMulti,
        isExternal: binding.isExternal,
        decoratorCount: binding.decoratorCount,
        dependencies: Object.freeze(publicEdges),
      });

      publicNodes.push(snapshot);
      internalNodes.push({
        tokenId: binding.token.id,
        snapshot,
        edges: internalEdges,
      });
    }

    const frozenNodes = Object.freeze(publicNodes);

    return Object.freeze({
      nodes: frozenNodes,
      toMermaid(): string {
        return ContainerInspector.#renderMermaid(internalNodes);
      },
    });
  }

  static #renderMermaid(nodes: readonly InternalNodeMeta[]): string {
    const lines: string[] = ["flowchart LR"];
    const nodeIdsByTokenId = new Map<symbol, string[]>();

    nodes.forEach((entry, index) => {
      const id = `n${index}`;
      const existing = nodeIdsByTokenId.get(entry.tokenId);
      if (existing !== undefined) {
        existing.push(id);
      } else {
        nodeIdsByTokenId.set(entry.tokenId, [id]);
      }

      const { snapshot } = entry;
      const tags: string[] = [snapshot.lifetime];
      if (snapshot.isExternal) {
        tags.push("external");
      }
      if (snapshot.isAsync) {
        tags.push("async");
      }
      if (snapshot.decoratorCount > 0) {
        tags.push(`decorated x${snapshot.decoratorCount}`);
      }

      const safeName = snapshot.tokenName.replaceAll('"', "'");
      lines.push(`  ${id}["${safeName} (${tags.join(", ")})"]`);
    });

    let unboundIdx = nodes.length;
    const unboundNodeIds = new Map<symbol, string>();

    nodes.forEach((entry, index) => {
      const fromId = `n${index}`;
      for (const edge of entry.edges) {
        const targetIds = nodeIdsByTokenId.get(edge.targetTokenId);

        if (targetIds === undefined || targetIds.length === 0) {
          let toId = unboundNodeIds.get(edge.targetTokenId);
          if (toId === undefined) {
            toId = `n${unboundIdx}`;
            unboundIdx += 1;
            unboundNodeIds.set(edge.targetTokenId, toId);
            const safeTarget = edge.targetTokenName.replaceAll('"', "'");
            const suffix =
              edge.targetTokenId === ScopeFactoryToken.id ? "singleton, built-in" : "unbound";
            lines.push(`  ${toId}["${safeTarget} (${suffix})"]`);
          }
          lines.push(ContainerInspector.#formatEdge(fromId, toId, edge.kind));
          continue;
        }

        if (edge.kind === "many") {
          for (const toId of targetIds) {
            lines.push(`  ${fromId} -->|many| ${toId}`);
          }
        } else {
          const primaryId = targetIds[targetIds.length - 1];
          if (primaryId !== undefined) {
            lines.push(ContainerInspector.#formatEdge(fromId, primaryId, edge.kind));
          }
        }
      }
    });

    return lines.join("\n");
  }

  static #formatEdge(fromId: string, toId: string, kind: GraphEdgeSnapshot["kind"]): string {
    if (kind === "required") {
      return `  ${fromId} --> ${toId}`;
    }
    if (kind === "many") {
      return `  ${fromId} -->|many| ${toId}`;
    }
    return `  ${fromId} -.->|${kind}| ${toId}`;
  }
}
