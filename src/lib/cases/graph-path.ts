import type { ReportGraph } from "@/lib/risk/graph";
import type { CasePath } from "./paths";

/** Match the asset, direction and saved transaction, including parallel edges. */
export function casePathElements(graph: ReportGraph, path?: CasePath) {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  if (!path) return { nodes, edges };
  const asset = path.criteria?.asset ?? (path.chain === "tron" ? "USDT" : "BTC");
  for (const hop of path.hops) {
    const source = `a:${hop.from}`;
    const target = `a:${hop.to}`;
    for (const edge of graph.edges) {
      if (edge.kind !== "transfer" || edge.asset !== asset || edge.source !== source || edge.target !== target
        || !edge.transactions?.some(tx => tx.txId.toLowerCase() === hop.txId.toLowerCase())) continue;
      edges.add(edge.id);
      nodes.add(source);
      nodes.add(target);
    }
  }
  return { nodes, edges };
}
