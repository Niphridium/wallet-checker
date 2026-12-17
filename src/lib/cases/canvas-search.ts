import { uniqueAddressLabels } from "./graph-label-spacing";
import type { CaseAnnotation } from "./annotations";
import type { CaseNodeViews } from "./model";
import { categoryNames, observationsByPeer } from "@/lib/risk/graph-counterparties";
import type { CounterpartyCategory, GraphEdge, ReportGraph } from "@/lib/risk/graph";
import { shortAddr } from "@/shared/short-addr";

export type CanvasMatch = {
  kind: "address" | "entity" | "transaction" | "annotation";
  id: string;
  title: string;
  detail?: string;
  txId?: string;
  asset?: GraphEdge["asset"];
  endpoints?: string[];
  categories?: CounterpartyCategory[];
};

// Edge IDs are local to each projection. Resolve using the directed transfer and its asset.
export function canvasMatchIndex(graph: ReportGraph) {
  const nodes = new Set(graph.nodes.map(node => node.id));
  const flows = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.kind !== "transfer") continue;
    for (const tx of edge.transactions ?? []) {
      const key = JSON.stringify([edge.asset, edge.source, edge.target, tx.txId.toLowerCase()]);
      const ids = flows.get(key);
      if (ids) ids.push(edge.id);
      else flows.set(key, [edge.id]);
    }
  }
  return (match: CanvasMatch): CanvasMatch | undefined => {
    if (match.kind === "annotation") return match;
    if (match.kind !== "transaction") return nodes.has(match.id) ? match : undefined;
    if (!match.txId || !match.endpoints) return;
    const ids = flows.get(JSON.stringify([match.asset, ...match.endpoints, match.txId.toLowerCase()]));
    if (ids?.includes(match.id)) return match;
    if (ids?.length === 1) return { ...match, id: ids[0] };
  };
}

export type SnapshotCanvasSearch = {
  read: () => ReportGraph;
  reveal: (match: CanvasMatch) => CanvasMatch | undefined;
  reset?: () => void;
};

export function searchCanvas(graph: ReportGraph, views: CaseNodeViews | undefined, annotations: CaseAnnotation[], input: string): CanvasMatch[] {
  const query = input.trim();
  if (!query) return [];
  const folded = query.toLowerCase();
  const matches: { item: CanvasMatch; rank: number }[] = [];
  function add(item: CanvasMatch, values: string[], exactCase = false) {
    const needle = exactCase ? query : folded;
    let rank = 3;
    for (const value of values) {
      const haystack = exactCase ? value : value.toLowerCase();
      if (haystack === needle) rank = 0;
      else if (haystack.startsWith(needle)) rank = Math.min(rank, 1);
      else if (haystack.includes(needle)) rank = Math.min(rank, 2);
    }
    if (rank < 3) matches.push({ item, rank });
  }
  const categories = observationsByPeer(graph.categoryObservations ?? []);
  const names = new Map<string, string>();
  const compact = uniqueAddressLabels(graph.nodes.flatMap(node => node.address ? [node.address] : []));
  for (const node of graph.nodes) {
    const label = views?.[node.id]?.label || node.fullLabel || node.label;
    const detail = node.address && node.address !== label ? node.address : undefined;
    const item: CanvasMatch = { kind: node.type === "entity" ? "entity" : "address", id: node.id, title: label, detail };
    names.set(node.id, node.address ? compact.get(node.address)! : label);
    const text = [views?.[node.id]?.label, node.fullLabel, node.label].filter((name): name is string =>
      Boolean(name && name !== node.address && (!node.address || name !== shortAddr(node.address))));
    const address = node.address;
    if (address) {
      const bech32 = /^bc1/i.test(address);
      const target = bech32 ? address.toLowerCase() : address;
      const needle = bech32 ? folded : query;
      if (target.includes(needle)) { add(item, [address], !bech32); continue; }
    }
    const matchingCategories = (categories.get(node.id) ?? []).map(row => row.category).filter(category =>
      Object.values(categoryNames[category]).some(name => name.toLowerCase().includes(folded)));
    if (matchingCategories.length) {
      item.categories = [...new Set(matchingCategories)];
      for (const category of item.categories) text.push(...Object.values(categoryNames[category]));
    }
    add(item, text);
  }
  const hash = /^(?:0x)?[a-f\d]+$/i.test(query) ? folded.replace(/^0x/, "") : "";
  if (hash) for (const edge of graph.edges) {
    if (edge.kind !== "transfer") continue;
    for (const tx of edge.transactions ?? []) {
      const value = tx.txId.toLowerCase();
      if (!value.includes(hash)) continue;
      matches.push({ rank: value === hash ? 0 : value.startsWith(hash) ? 1 : 2, item: {
        kind: "transaction", id: edge.id, asset: edge.asset, txId: tx.txId, title: tx.txId,
        detail: [edge.asset, names.get(edge.source) + " → " + names.get(edge.target)].filter(Boolean).join(" · "),
        endpoints: [edge.source, edge.target],
      } });
    }
  }
  for (const entry of annotations) add({ kind: "annotation", id: "annotation:" + entry.id, title: entry.text }, [entry.text]);
  return matches.sort((a, b) => a.rank - b.rank).map(row => row.item);
}
