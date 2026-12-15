import type { CaseDocument } from "./model";
import { pathAsset, type CasePath, type PathTransfer } from "./paths";
import { buildGraph, type GraphTransaction, type ReportGraph } from "@/lib/risk/graph";
import { graphTxUnits } from "@/lib/risk/graph-transfer-filter";
import type { GraphRouteSelection } from "@/lib/risk/graph-indirect";

export function matchesGraphRoute(path: CasePath, selection: GraphRouteSelection) {
  return (path.criteria?.asset ?? pathAsset(path.chain)) === selection.asset && path.hops.length === 2 && path.hops.every((hop, i) => {
    const leg = selection.hops[i];
    return leg && hop.from === leg.from && hop.to === leg.to && hop.txId.toLowerCase() === leg.txId.toLowerCase()
      && hop.timestamp === leg.time && graphTxUnits(hop, selection.asset)?.toString() === leg.units;
  });
}

// Resolve both legs against the owner's saved sources. Keep the report and timestamp for each observation.
export function resolveGraphRoute(document: CaseDocument, selection: GraphRouteSelection): CasePath | undefined {
  const [a,b] = selection.hops;
  if (selection.hops.length !== 2 || a.to !== b.from || new Set([a.from,a.to,b.to]).size !== 3
    || a.time >= b.time || a.txId.toLowerCase() === b.txId.toLowerCase()) return;
  const chain = selection.asset === "BTC" ? "bitcoin" : "tron";
  const found: (PathTransfer | undefined)[] = [undefined, undefined];
  function consider(from: string, to: string, tx: GraphTransaction, reportId: string, checkedAt: string) {
    const i = selection.hops.findIndex(leg => leg.from === from && leg.to === to && leg.time === tx.timestamp
      && leg.txId.toLowerCase() === tx.txId.toLowerCase());
    if (i < 0 || found[i]) return;
    const units = graphTxUnits(tx, selection.asset);
    if (units === undefined || units <= BigInt(0) || units.toString() !== selection.hops[i].units) return;
    found[i] = { ...tx, from, to, reportId, checkedAt };
  }
  function inspect(graph: ReportGraph, id: string, checkedAt: string) {
    for (const edge of graph.edges) {
      if (edge.kind !== "transfer" || edge.asset !== selection.asset) continue;
      const from = edge.source.slice(2), to = edge.target.slice(2);
      if (!selection.hops.some(hop => hop.from === from && hop.to === to)) continue;
      for (const tx of edge.transactions ?? []) consider(from, to, tx, id, edge.checkedAt ?? checkedAt);
    }
  }
  for (const snapshot of document.snapshots) {
    if (snapshot.chain === chain) inspect(snapshot.graph, snapshot.id, snapshot.checkedAt);
  }
  for (const report of document.deepChecks ?? []) {
    if (found.every(Boolean)) break;
    if (report.chain === chain && report.facts.historyStatus !== "error" && document.addresses.some(item => item.address === report.address))
      inspect(buildGraph(report, document.addresses), report.id, report.facts.indexedHistory?.updatedAt ?? report.generatedAt);
  }
  for (const path of document.paths ?? []) {
    if ((path.criteria?.asset ?? pathAsset(path.chain)) === selection.asset) for (const hop of path.hops) consider(hop.from, hop.to, hop, hop.reportId, hop.checkedAt);
  }
  if (found[0] && found[1]) return { chain, ...(selection.asset === "TRX" && { criteria: { asset: selection.asset } }), hops: [found[0], found[1]] };
}
