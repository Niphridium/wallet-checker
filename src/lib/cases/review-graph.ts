import { shortAddr, type GraphEdge, type GraphNode } from "@/lib/risk/graph";
import { buildCaseGraph, type CaseAddress, type CasePosition, type CaseSnapshot } from "./model";
import { layoutCaseGraph } from "./graph-layout";
import { pathAsset } from "./paths";
import type { ReviewEvidence } from "./review";

export const reviewEvidenceAnchor = (reference: string) => `review-evidence-${reference}`;

export function buildReviewGraph(evidence: ReviewEvidence[], positions: Record<string, CasePosition> = {}) {
  const addresses = new Map<string, CaseAddress>();
  for (const { address, chain } of evidence) {
    if (address) addresses.set(address, { address, chain });
  }

  const keyFor = ({ source, target, asset }: Pick<GraphEdge, "source" | "target" | "asset">) => JSON.stringify([source, target, asset]);
  const citationsByLink = new Map<string, Set<string>>();
  const snapshots: CaseSnapshot[] = [];
  for (const item of evidence) {
    const nodes = new Map<string, GraphNode>();
    const edges: GraphEdge[] = [];
    function includeNode(address?: string) {
      if (!address) return;
      const id = `a:${address}`;
      if (!nodes.has(id)) nodes.set(id, {
        id, address, label: shortAddr(address), type: addresses.has(address) ? "address" : "wallet", risk: "none", x: 0, y: 0,
      });
      return id;
    }

    includeNode(item.address);
    includeNode(item.destination);
    for (const { edgeId, from, to, asset, ...tx } of item.transfers) {
      if (!tx.txId || !Number.isFinite(tx.amount) || tx.amount <= 0 || (asset !== pathAsset(item.chain) && !(item.chain === "tron" && asset === "TRX"))) continue;
      const source = includeNode(from);
      const target = includeNode(to);
      if (!source || !target) continue;
      const edge: GraphEdge = { id: edgeId, source, target, asset, kind: "transfer", transactions: [tx],
        direction: !addresses.has(from) && addresses.has(to) ? "in" : "out" };
      edges.push(edge);
      const key = keyFor(edge);
      const references = citationsByLink.get(key) ?? new Set<string>();
      references.add(item.reference);
      citationsByLink.set(key, references);
    }

    const first = nodes.values().next().value;
    if (first?.address) snapshots.push({ id: item.id, chain: item.chain, address: first.address, checkedAt: item.at,
      graph: { nodes: [...nodes.values()], edges, width: 1000, height: 620,
        ...(item.risk && item.address && { assessments: [{ address: item.address, chain: item.chain,
          generatedAt: item.at, score: item.risk.score, complete: item.risk.complete }] }),
      } });
  }

  const graph = layoutCaseGraph(buildCaseGraph({ addresses: [...addresses.values()], snapshots, positions: {} }), positions);
  const references = new Map(graph.edges.map(edge => [edge.id, [...citationsByLink.get(keyFor(edge)) ?? []].map(label => ({
    label, href: `#${reviewEvidenceAnchor(label)}`,
  }))]));
  return { graph, references };
}
