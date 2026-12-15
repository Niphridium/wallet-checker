import type { GraphEdge, GraphTransaction } from "../risk/graph";
import { graphTxTime, graphTxUnits } from "../risk/graph-timeline";
import { graphVolumeUnits } from "../risk/graph-transfer-filter";
import { roundedUsdAmount, transferUsdUnits, transferUsdAmount, type CaseAnnotation } from "./annotations";

/** A transaction hash may cover several transfers, even within the same asset. */
export function savedTransferEstimate(annotations: readonly CaseAnnotation[], edge: GraphEdge, tx: GraphTransaction) {
  if (!annotations.length || !edge.asset || edge.kind !== "transfer") return;
  const time = graphTxTime(tx);
  const units = graphTxUnits(tx, edge.asset)?.toString();
  if (time === undefined || units === undefined) return;
  const hash = tx.txId.toLowerCase();
  const from = edge.source.replace(/^a:/, "");
  const to = edge.target.replace(/^a:/, "");
  const annotation = annotations.find(({ transfer, usdQuote }) => transfer && usdQuote
    && transfer.asset === edge.asset && transfer.from === from && transfer.to === to
    && transfer.txId.toLowerCase() === hash && usdQuote.units === units && Date.parse(usdQuote.transferAt) === time);
  if (!annotation?.usdQuote) return;
  return { annotation, quote: annotation.usdQuote, amount: transferUsdAmount(edge.asset, annotation.usdQuote) };
}

function rawConnectionUsd(annotations: readonly CaseAnnotation[], edge: GraphEdge) {
  if (!annotations.length || !edge.asset || edge.kind !== "transfer") return;
  const hashes = new Set<string>();
  let valued = 0, duplicate = false;
  let usd = BigInt(0), valuedUnits = BigInt(0);
  for (const tx of edge.transactions ?? []) {
    const hash = tx.txId.toLowerCase();
    if (hashes.has(hash)) { duplicate = true; continue; }
    hashes.add(hash);
    const estimate = savedTransferEstimate(annotations, edge, tx);
    if (!estimate) continue;
    usd += transferUsdUnits(edge.asset, estimate.quote);
    valuedUnits += BigInt(estimate.quote.units);
    valued++;
  }
  if (!valued) return;
  const complete = !duplicate && valued === hashes.size && valuedUnits === graphVolumeUnits(edge);
  return { usd, valued, hashes: hashes.size, complete };
}

export function displayUsd(usd: bigint, complete: boolean) {
  const amount = roundedUsdAmount(usd);
  return { amount, subcent: usd > BigInt(0) && amount === "0.00", complete };
}

export function connectionUsdEstimate(annotations: readonly CaseAnnotation[], edge: GraphEdge) {
  const result = rawConnectionUsd(annotations, edge);
  if (result) return { ...displayUsd(result.usd, result.complete), valued: result.valued, hashes: result.hashes };
}

type FlowDirection = "in" | "out" | "self";

export function savedFlowUsd(annotations: readonly CaseAnnotation[], edges: readonly GraphEdge[]) {
  let usd = BigInt(0), valued = 0, complete = true;
  for (const edge of edges) {
    const estimate = rawConnectionUsd(annotations, edge);
    if (estimate) { usd += estimate.usd; valued++; }
    if (!estimate?.complete) complete = false;
  }
  return { valued, usd: valued ? usd : undefined, estimate: valued ? displayUsd(usd, complete) : undefined };
}

export function visibleUsdFlows(annotations: readonly CaseAnnotation[], links: readonly { direction: string; edge: GraphEdge }[]) {
  return (["in", "out", "self"] as FlowDirection[]).flatMap(direction => {
    const group = links.filter(link => link.direction === direction);
    if (!group.length) return [];
    const { valued, estimate } = savedFlowUsd(annotations, group.map(link => link.edge));
    return [{ direction, links: group, valued, estimate }];
  });
}

export function connectionUsdLabel(estimate: ReturnType<typeof displayUsd> | undefined, ru: boolean) {
  if (!estimate) return ru ? "USD · нет курса" : "USD · no rate";
  const [whole, cents] = estimate.amount.split(".");
  const amount = BigInt(whole).toLocaleString(ru ? "ru-RU" : "en-US") + (ru ? "," : ".") + cents;
  const value = estimate.subcent ? (ru ? "< 0,01 USD" : "< 0.01 USD") : "≈ " + amount + " USD";
  return estimate.complete ? value : value + (ru ? " · частично" : " · partial");
}
