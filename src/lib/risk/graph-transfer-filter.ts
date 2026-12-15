import type { GraphEdge, GraphTransaction, ReportGraph } from "./graph";
import { coveredUsdtUnits, usdtUnits } from "./usdt";

export type GraphAsset = NonNullable<GraphEdge["asset"]>;
export type TransferFilterInput = { asset: GraphAsset | ""; from: string; through: string; minimum: string };
export const emptyTransferFilter: TransferFilterInput = { asset: "", from: "", through: "", minimum: "" };

export type TransferFilter = { asset?: GraphAsset; from?: number; until?: number; minimum?: bigint };
const decimalPlaces = (asset: GraphAsset) => asset === "BTC" ? 8 : 6;

function midnight(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const instant = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === date ? instant.getTime() : undefined;
}

export function parseGraphUnits(value: string, asset: GraphAsset) {
  const parts = /^(\d{1,30})(?:[.,](\d+))?$/.exec(value.trim());
  const precision = decimalPlaces(asset);
  if (!parts || (parts[2]?.length ?? 0) > precision) return undefined;
  return BigInt(parts[1] + (parts[2] ?? "").padEnd(precision, "0"));
}

export function parseTransferFilter(input: TransferFilterInput, onlyAsset?: GraphAsset):
  { filter: TransferFilter } | { error: "dates" | "minimum" } {
  const from = input.from ? midnight(input.from) : undefined;
  const end = input.through ? midnight(input.through) : undefined;
  if ((input.from && from === undefined) || (input.through && end === undefined)
    || (from !== undefined && end !== undefined && from > end)) return { error: "dates" };
  const asset = input.asset || onlyAsset;
  const minimum = input.minimum.trim() && asset ? parseGraphUnits(input.minimum, asset) : undefined;
  if (input.minimum.trim() && minimum === undefined) return { error: "minimum" };
  return { filter: {
    asset: input.asset || (minimum !== undefined ? asset : undefined),
    from, until: end === undefined ? undefined : end + 86_400_000, minimum,
  } };
}

export function transactionUnits(tx: GraphTransaction, asset: GraphAsset) {
  return asset !== "BTC" ? usdtUnits(tx) : BigInt(Math.round(tx.amount * 1e8));
}

export function graphTxUnits(tx: GraphTransaction, asset?: GraphAsset) {
  if (!asset) return undefined;
  if (asset !== "BTC" && tx.amountUnits && /^\d{1,81}$/.test(tx.amountUnits)) return BigInt(tx.amountUnits);
  if (!Number.isFinite(tx.amount) || tx.amount < 0 || !Number.isSafeInteger(Math.round(tx.amount * (asset === "BTC" ? 1e8 : 1e6)))) return undefined;
  return transactionUnits(tx, asset);
}

export function graphTransactionsUnits(rows: readonly GraphTransaction[], asset?: GraphAsset) {
  let total = BigInt(0);
  for (const tx of rows) {
    const units = graphTxUnits(tx, asset);
    if (units === undefined) return undefined;
    total += units;
  }
  return total;
}

export function graphVolumeUnits(edge: GraphEdge) {
  if (edge.asset && edge.volumeUnits && /^\d{1,81}$/.test(edge.volumeUnits)) return BigInt(edge.volumeUnits);
  if (edge.asset === "USDT") {
    const exact = coveredUsdtUnits(edge.volume, edge.transactions);
    if (exact !== undefined) return exact;
  }
  if (edge.volume !== undefined) return graphTxUnits({ txId: "", amount: edge.volume }, edge.asset);
  return undefined;
}

/** Count the saved events on one directed connection; BTC is counted by transaction hash. */
export function graphConnectionCount(edge: GraphEdge) {
  const rows = edge.transactions ?? [];
  if (!rows.length || !edge.asset) return undefined;
  const total = graphVolumeUnits(edge);
  let exact = total !== undefined && graphTransactionsUnits(rows, edge.asset) === total;
  const hashes = new Map<string, { count: number; indices: Set<number> }>();
  for (const row of rows) {
    const hash = row.txId.trim().toLowerCase();
    if (!hash) { exact = false; continue; }
    const previous = hashes.get(hash);
    const item = previous ?? { count: 1, indices: new Set<number>() };
    if (previous) exact = false;
    if (edge.asset !== "BTC") {
      for (const event of row.indexedEvents ?? []) {
        if (!Number.isSafeInteger(event.index) || event.index < 0 || item.indices.has(event.index)) exact = false;
        else item.indices.add(event.index);
      }
      if (typeof row.eventCount === "number" && Number.isSafeInteger(row.eventCount) && row.eventCount > 0) {
        if (row.eventCount < item.indices.size) exact = false;
        item.count = Math.max(item.count, row.eventCount);
      } else if (!row.indexedEvents?.length || !row.amountUnits ||
        row.indexedEvents.some(event => !/^\d{1,81}$/.test(event.amountUnits)) ||
        row.indexedEvents.reduce((sum, event) => sum + BigInt(event.amountUnits), BigInt(0)).toString() !== row.amountUnits) {
        exact = false;
      }
    }
    hashes.set(hash, item);
  }
  if (!hashes.size) return undefined;
  let count = 0;
  for (const item of hashes.values()) count += Math.max(item.count, item.indices.size);
  return { count, exact };
}

export function connectionCountText(edge: GraphEdge, ru: boolean) {
  const measure = graphConnectionCount(edge);
  const label = edge.asset === "BTC" ? (ru ? "Транзакции BTC" : "BTC transactions")
    : (ru ? "Переводы" : "Transfers") + (edge.asset ? " " + edge.asset : "");
  if (!measure) return label + " · " + (ru ? "количество неизвестно" : "count unknown");
  return label + " · " + (measure.exact ? "" : ru ? "не менее " : "at least ") + measure.count.toLocaleString(ru ? "ru-RU" : "en-US");
}

export function validTransferTime(timestamp?: number): timestamp is number {
  return typeof timestamp === "number" && timestamp > 0 && Number.isFinite(new Date(timestamp).getTime());
}

export function transferTimeMatches(timestamp: number | undefined, { from, until }: TransferFilter) {
  return (from === undefined && until === undefined) || (validTransferTime(timestamp)
    && timestamp >= (from ?? -Infinity) && timestamp < (until ?? Infinity));
}

export function graphDecimalAmount(units: string, asset: GraphAsset | "USD") {
  const precision = asset === "USD" ? 18 : decimalPlaces(asset);
  const digits = units.padStart(precision + 1, "0");
  const fraction = digits.slice(-precision).replace(/0+$/, "");
  return digits.slice(0, -precision) + (fraction ? "." + fraction : "");
}

export function formatGraphUnits(units: string, asset: GraphAsset, locale: string) {
  const [integer, fraction] = graphDecimalAmount(units, asset).split(".");
  const formatter = new Intl.NumberFormat(locale);
  const number = formatter.format(BigInt(integer));
  if (!fraction) return number;
  const decimal = formatter.formatToParts(1.1).find(part => part.type === "decimal")?.value ?? ".";
  return number + decimal + fraction;
}

export function edgeAmount(edge: GraphEdge, locale: string) {
  const units = graphVolumeUnits(edge);
  return units !== undefined && edge.asset ? formatGraphUnits(units.toString(), edge.asset, locale)
    : edge.volume?.toLocaleString(locale, { maximumFractionDigits: edge.asset === "BTC" ? 8 : 6 }) ?? "—";
}

/** Missing dates and unitemized amounts cannot be assigned to a UTC date range. */
export function dateFilterOmissions(edges: GraphEdge[], filter: TransferFilter) {
  let undatedRows = 0;
  let incompleteLinks = 0;
  for (const edge of edges) {
    if (edge.kind !== "transfer" || !edge.asset || (filter.asset && filter.asset !== edge.asset)) continue;
    const rows = edge.transactions ?? [];
    const volume = graphVolumeUnits(edge);
    const subtotal = graphTransactionsUnits(rows, edge.asset);
    if (!rows.length || (volume !== undefined && (subtotal === undefined || subtotal < volume))) incompleteLinks++;
    for (const row of rows) {
      if (validTransferTime(row.timestamp)) continue;
      const units = graphTxUnits(row, edge.asset);
      if (units !== undefined && units > BigInt(0) && (filter.minimum === undefined || units >= filter.minimum)) undatedRows++;
    }
  }
  return { undatedRows, incompleteLinks };
}

export function filterGraphTransfers(graph: ReportGraph, filter?: TransferFilter): ReportGraph {
  if (!filter) return graph;
  const { asset, from, until, minimum } = filter;
  const dated = from !== undefined || until !== undefined;
  if (!asset && !dated && minimum === undefined) return graph;
  const edges: GraphEdge[] = [];
  for (const edge of graph.edges) {
    if (edge.kind !== "transfer" || !edge.asset || (asset && edge.asset !== asset)) continue;
    if (!dated && minimum === undefined) {
      edges.push(edge);
      continue;
    }
    const transactions: GraphTransaction[] = [];
    let total = BigInt(0);
    for (const tx of edge.transactions ?? []) {
      if (!transferTimeMatches(tx.timestamp, filter)) continue;
      const units = graphTxUnits(tx, edge.asset);
      if (units === undefined || units <= BigInt(0) || (minimum !== undefined && units < minimum)) continue;
      transactions.push(tx);
      total += units;
    }
    if (!transactions.length) continue;
    edges.push({ ...edge, transactions, volume: Number(total) / (10 ** decimalPlaces(edge.asset)), volumeUnits: total.toString() });
  }
  const endpoints = new Set(edges.flatMap(edge => [edge.source, edge.target]));
  return { ...graph, edges, nodes: graph.nodes.filter(node => node.type === "address" || endpoints.has(node.id)) };
}
