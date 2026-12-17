import type { CounterpartyCategory, GraphCategoryObservation, GraphEdge, GraphNode } from "../risk/graph";
import { observationsByPeer } from "../risk/graph-counterparties";
import type { CaseNodeViews } from "./model";
import { connectionColorKey } from "./connection-colors";
import { shortAddr } from "@/shared/short-addr";

export type ConnectionGroup = "all" | "named" | "unknown" | CounterpartyCategory;

export function nodeConnectionGroups(focus: string, edges: readonly GraphEdge[], nodes: ReadonlyMap<string, GraphNode>,
  observations: readonly GraphCategoryObservation[], views: CaseNodeViews | undefined,
  protectedIds: ReadonlySet<string>, hidden: ReadonlySet<string>) {
  const byPeer = observationsByPeer(observations);
  const groups = new Map<ConnectionGroup, Set<string>>();
  for (const edge of edges) {
    if (edge.source !== focus && edge.target !== focus) continue;
    const key = connectionColorKey(edge);
    if (!key || hidden.has(key) || protectedIds.has(edge.id)) continue;
    const add = (group: ConnectionGroup) => {
      const keys = groups.get(group) ?? new Set<string>();
      keys.add(key);
      groups.set(group, keys);
    };
    add("all");
    if (edge.source === edge.target) continue;
    const peer = edge.source === focus ? edge.target : edge.source;
    const node = nodes.get(peer);
    const categories = byPeer.get(peer) ?? [];
    const label = node?.label.trim();
    const address = node?.address;
    if (views?.[peer]?.label?.trim() || categories.some(item => item.category === "service") ||
      (address && label && label !== shortAddr(address) && !address.startsWith(label))) add("named");
    for (const item of categories) add(item.category);
    if (!categories.length) add("unknown");
  }
  return groups;
}

// A group either fits in the stored graph view in full or the current view stays intact.
export function changeHiddenConnections(current: ReadonlySet<string>, requested: readonly string[], hide: boolean, limit: number) {
  const changed = [...new Set(requested)].filter(key => current.has(key) !== hide);
  if (!changed.length || (hide && current.size + changed.length > limit)) return;
  const keys = new Set(current);
  for (const key of changed) {
    if (hide) keys.add(key);
    else keys.delete(key);
  }
  return { keys, changed };
}
