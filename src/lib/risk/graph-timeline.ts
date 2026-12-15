import type { GraphEdge, GraphTransaction } from "./graph";
import { graphTxUnits, validTransferTime, type GraphAsset } from "./graph-transfer-filter";

export function graphTxTime(tx: GraphTransaction) {
  const value = tx.timestamp;
  return validTransferTime(value) ? value : undefined;
}

export function graphTransferPeriod(edge: GraphEdge) {
  let first: number | undefined;
  let last: number | undefined;
  let undated = 0;
  for (const tx of edge.transactions ?? []) {
    const time = graphTxTime(tx);
    if (time === undefined) undated++;
    else {
      first = first === undefined ? time : Math.min(first, time);
      last = last === undefined ? time : Math.max(last, time);
    }
  }
  return { first, last, undated };
}

export { graphTxUnits } from "./graph-transfer-filter";

type GraphDay = { day: number | null; transactions: GraphTransaction[]; units?: bigint };

export function graphTransferDays(edge: GraphEdge): GraphDay[] {
  const days = new Map<number | null, GraphDay>();
  const byTime = [...edge.transactions ?? []].sort((a, b) => (graphTxTime(b) ?? 0) - (graphTxTime(a) ?? 0));
  for (const tx of byTime) {
    const time = graphTxTime(tx);
    const day = time === undefined ? null : Math.floor(time / 86_400_000) * 86_400_000;
    const group: GraphDay = days.get(day) ?? { day, transactions: [], units: BigInt(0) };
    const units = graphTxUnits(tx, edge.asset);
    group.units = group.units !== undefined && units !== undefined ? group.units + units : undefined;
    group.transactions.push(tx);
    days.set(day, group);
  }
  return [...days.values()];
}

/** Counts distinct hashes per UTC period, including empty periods between active ones. */
export function graphActivityBins(rows: readonly { time?: number; tx: GraphTransaction }[]) {
  const dayMs = 86_400_000;
  const days = new Map<number, Set<string>>();
  for (const { time, tx } of rows) {
    if (time === undefined) continue;
    const day = Math.floor(time / dayMs);
    const hashes = days.get(day) ?? new Set<string>();
    hashes.add(tx.txId.toLowerCase());
    days.set(day, hashes);
  }
  if (!days.size) return [];
  const first = Math.min(...days.keys()), last = Math.max(...days.keys());
  const width = Math.ceil((last - first + 1) / 28);
  const date = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
  const bins = Array.from({ length: Math.ceil((last - first + 1) / width) }, (_, index) => {
    const start = first + index * width;
    return { from: date(start), through: date(Math.min(last, start + width - 1)), hashes: new Set<string>() };
  });
  for (const [day, entries] of days) {
    const bin = bins[Math.floor((day - first) / width)];
    for (const hash of entries) bin.hashes.add(hash);
  }
  return bins.map(({ from, through, hashes }) => ({ from, through, count: hashes.size }));
}

export type GraphTxOrder = "newest" | "oldest" | "largest" | "smallest";

export function orderGraphTransactions(rows: GraphTransaction[], order: GraphTxOrder, asset?: GraphAsset) {
  if (order === "newest") return rows; // Day groups and their rows are already newest first.
  if (order === "oldest") return [...rows].sort((a, b) => (graphTxTime(a) ?? Infinity) - (graphTxTime(b) ?? Infinity));
  return rows.map(tx => ({ tx, units: graphTxUnits(tx, asset) })).sort((a, b) => {
    if (a.units === b.units) return 0;
    if (a.units === undefined) return 1;
    if (b.units === undefined) return -1;
    const comparison = a.units < b.units ? -1 : 1;
    return order === "largest" ? -comparison : comparison;
  }).map(row => row.tx);
}
