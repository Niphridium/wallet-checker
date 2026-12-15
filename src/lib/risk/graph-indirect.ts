import type { GraphCategoryObservation, GraphEdge, GraphTransaction } from "./graph";
import { graphTxTime, graphTxUnits } from "./graph-timeline";

type Witness = { txId: string; time: number; units: string };
type Leg = { edge: GraphEdge; witness: Witness };
type Route = { first: Leg; second: Leg; gap: number; categories: GraphCategoryObservation[] };

export type GraphRouteSelection = { asset: NonNullable<GraphEdge["asset"]>; hops: (Witness & { from: string; to: string })[] };

export function graphRouteSelection(first: Leg, second: Leg): GraphRouteSelection {
  return { asset: first.edge.asset!, hops: [first, second].map(({ edge, witness }) => ({
    ...witness, from: edge.source.slice(2), to: edge.target.slice(2),
  })) };
}

export function graphTransferLeg(edge: GraphEdge, tx: GraphTransaction): Leg | undefined {
  if (edge.kind !== "transfer" || !edge.asset || !/^a:.+/.test(edge.source) || !/^a:.+/.test(edge.target) || edge.source === edge.target) return;
  const time = graphTxTime(tx);
  const units = graphTxUnits(tx, edge.asset);
  if (time === undefined || units === undefined || units <= BigInt(0) || !/^[a-f0-9]{64}$/i.test(tx.txId)) return;
  return { edge, witness: { time, units: units.toString(), txId: tx.txId } };
}

export function joinGraphTransfers(a: Leg, b: Leg) {
  if (a.edge.asset !== b.edge.asset) return { error: "asset" } as const;
  if (a.witness.txId.toLowerCase() === b.witness.txId.toLowerCase()) return { error: "hash" } as const;
  const [first, second] = a.edge.target === b.edge.source ? [a, b] : [b, a];
  if (first.edge.target !== second.edge.source || first.edge.source === second.edge.target) return { error: "direction" } as const;
  if (first.witness.time >= second.witness.time) return { error: "time" } as const;
  return { route: graphRouteSelection(first, second) };
}

function datedTransfers(edge: GraphEdge) {
  const rows: Witness[] = [];
  for (const tx of edge.transactions ?? []) {
    const leg = graphTransferLeg(edge, tx);
    if (leg) rows.push(leg.witness);
  }
  return rows.sort((a, b) => a.time - b.time || a.txId.localeCompare(b.txId));
}

// Both lists are sorted by UTC time. Keep a second candidate with a different
// hash because one BTC transaction can be present on both edges.
function closestTransfers(earlier: Witness[], later: Witness[]) {
  let index = 0;
  let latest: Witness | undefined;
  let alternate: Witness | undefined;
  let best: { start: Witness; finish: Witness; gap: number } | undefined;
  for (const finish of later) {
    while (index < earlier.length && earlier[index].time < finish.time) {
      const candidate = earlier[index++];
      if (latest && candidate.txId.toLowerCase() !== latest.txId.toLowerCase()) alternate = latest;
      latest = candidate;
    }
    const start = latest?.txId.toLowerCase() === finish.txId.toLowerCase() ? alternate : latest;
    if (!start) continue;
    const gap = finish.time - start.time;
    if (!best || gap < best.gap) best = { start, finish, gap };
  }
  return best;
}

// Return one dated example for each visible two-edge route. Amounts across the two edges
// cannot establish how much of the first payment funded the second.
export function indirectGraphRoutes(focus: string, direction: "in" | "out", edges: readonly GraphEdge[],
  observations: readonly GraphCategoryObservation[]) {
  const labels = new Map<string, GraphCategoryObservation[]>();
  for (const item of observations) {
    const key = "a:" + item.address;
    const items = labels.get(key) ?? [];
    items.push(item);
    labels.set(key, items);
  }
  const routes: Route[] = [];
  if (!labels.size) return routes;
  const next = new Map<string, GraphEdge[]>();
  const incident: GraphEdge[] = [];
  for (const edge of edges) {
    if (edge.kind !== "transfer" || !edge.asset || edge.source === edge.target || !edge.transactions?.length) continue;
    const from = direction === "out" ? edge.source : edge.target;
    const to = direction === "out" ? edge.target : edge.source;
    if (from === focus) incident.push(edge);
    else if (to !== focus && labels.has(to)) {
      const candidates = next.get(from) ?? [];
      candidates.push(edge);
      next.set(from, candidates);
    }
  }
  const cache = new Map<GraphEdge, Witness[]>();
  function dated(edge: GraphEdge) {
    let values = cache.get(edge);
    if (!values) {
      values = datedTransfers(edge);
      cache.set(edge, values);
    }
    return values;
  }
  for (const near of incident) {
    const via = direction === "out" ? near.target : near.source;
    for (const far of next.get(via) ?? []) {
      if (far.asset !== near.asset) continue;
      const [first, second] = direction === "out" ? [near, far] : [far, near];
      const pair = closestTransfers(dated(first), dated(second));
      if (!pair) continue;
      const { start, finish } = pair;
      const terminal = direction === "out" ? far.target : far.source;
      routes.push({ first: { edge: first, witness: start }, second: { edge: second, witness: finish },
        gap: pair.gap, categories: labels.get(terminal)! });
    }
  }
  return routes.sort((a, b) => a.gap - b.gap || a.first.edge.id.localeCompare(b.first.edge.id) || a.second.edge.id.localeCompare(b.second.edge.id));
}
