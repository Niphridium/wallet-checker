import type { Chain } from "@/lib/risk/types";
import type { ReportGraph } from "@/lib/risk/graph";
import { fitMinimap, minimapPoint } from "@/lib/risk/graph-minimap";
import type { CaseReviewRecord } from "./review";
import type { CaseDocument, CaseListItem } from "./model";

export const graphSearchModes = ["auto", "title", "label", "entity", "address", "transaction"] as const;
export type GraphSearchMode = typeof graphSearchModes[number];

export type GraphLibrarySearch = { q: string; mode: GraphSearchMode; page: number };

export function readGraphSearch(params: Record<string, unknown>): GraphLibrarySearch {
  const mode = graphSearchModes.find(value => value === params.mode) ?? "auto";
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const page = typeof params.page === "string" && /^[1-9]\d{0,3}$/.test(params.page) && Number(params.page) <= 1001
    ? Number(params.page) - 1 : 0;
  return { q, mode, page };
}

export function graphSearchParams(search: GraphLibrarySearch) {
  const params = new URLSearchParams();
  if (search.q) params.set("q", search.q);
  if (search.mode !== "auto") params.set("mode", search.mode);
  if (search.page) params.set("page", String(search.page + 1));
  return params;
}

export function graphListPath(search: GraphLibrarySearch, sourceQuery = "") {
  const params = new URLSearchParams(sourceQuery);
  graphSearchParams(search).forEach((value, key) => params.set(key, value));
  return "/graphs" + (params.size ? "?" + params : "");
}

export function withGraphReturn(path: string, search?: GraphLibrarySearch) {
  if (!search) return path;
  const [page, fragment] = path.split("#");
  const params = graphSearchParams(search);
  params.set("from", "graphs");
  return page + (page.includes("?") ? "&" : "?") + params + (fragment ? "#" + fragment : "");
}

export type GraphLibraryFocus = { kind: "address" | "transaction" | "node"; value: string };

export type GraphLibraryMatch = (GraphLibraryFocus | { kind: "title"; value: string }) & {
  version: number;
  chains: Chain[];
  section: "graph" | "evidence";
  name?: string;
  nameKind?: "label" | "entity";
};

export type GraphLibraryItem = CaseListItem & { nodes: number; edges: number; preview: GraphPreview; match?: GraphLibraryMatch; review?: Pick<CaseReviewRecord, "id" | "status"> };

export function graphLibraryFocusQuery(focus: GraphLibraryFocus | GraphLibraryMatch) {
  if (focus.kind === "title") return new URLSearchParams();
  const params = { address: "address", transaction: "tx", node: "node" } as const;
  return new URLSearchParams({ [params[focus.kind]]: focus.value });
}

export function graphFocusMatches(graph: ReportGraph, focus?: GraphLibraryFocus, annotations: CaseDocument["annotations"] = []): {
  id: string; nodes: string[]; txId?: string;
}[] {
  if (!focus) return [];
  if (focus.kind === "node" && focus.value.startsWith("annotation:")) {
    return annotations.some(note => "annotation:" + note.id === focus.value) ? [{ id: focus.value, nodes: [] }] : [];
  }
  if (focus.kind !== "transaction") {
    const node = graph.nodes.find(node => (focus.kind === "node" ? node.id : node.address) === focus.value);
    return node ? [{ id: node.id, nodes: [node.id] }] : [];
  }
  const hash = focus.value.toLowerCase();
  return graph.edges.flatMap(edge => {
    if (edge.kind !== "transfer") return [];
    const tx = edge.transactions?.find(item => item.txId.toLowerCase() === hash);
    return tx ? [{ id: edge.id, nodes: [edge.source, edge.target], txId: tx.txId }] : [];
  });
}

export type GraphPreview = {
  points: { x: number; y: number; anchor: boolean; flagged: boolean }[];
  lines: [number, number][];
  notes: { x: number; y: number }[];
  partial: boolean;
};

export function graphLibraryPreview(graph: ReportGraph, document: Pick<CaseDocument, "annotations" | "nodeViews">): GraphPreview {
  const visible = graph.nodes.filter(node => !document.nodeViews?.[node.id]?.hidden);
  const nodes = visible.slice(0, 80);
  const preview: GraphPreview = { points: [], lines: [], notes: [], partial: nodes.length < visible.length };
  const positions = [...nodes, ...(document.annotations ?? [])];
  if (!positions.length) return preview;
  const xs = positions.map(n => n.x), ys = positions.map(n => n.y);
  const projection = fitMinimap({ x1: Math.min(...xs), x2: Math.max(...xs), y1: Math.min(...ys), y2: Math.max(...ys) }, 112, 68, 8);
  preview.notes = (document.annotations ?? []).map(note => {
    const { x, y } = minimapPoint(projection, note);
    return { x: Math.round(x), y: Math.round(y) };
  });
  const indexes = new Map(nodes.map((n, i) => [n.id, i]));
  preview.points = nodes.map(node => {
    const { x, y } = minimapPoint(projection, node);
    return { x: Math.round(x), y: Math.round(y), anchor: node.type === "address", flagged: node.risk === "high" };
  });
  for (const edge of graph.edges) {
    const from = indexes.get(edge.source), to = indexes.get(edge.target);
    if (from === undefined || to === undefined) continue;
    if (preview.lines.length >= 160) { preview.partial = true; break; }
    preview.lines.push([from, to]);
  }
  return preview;
}
