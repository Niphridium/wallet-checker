import type { CaseAnnotation } from "../cases/annotations";
import { savedTransferEstimate } from "../cases/transfer-estimate";
import { csvField } from "../lists/csv-export";
import { transactionUrl } from "./evidence";
import type { GraphEdge, GraphTransaction } from "./graph";
import { graphTxTime, graphTxUnits } from "./graph-timeline";
import { graphDecimalAmount } from "./graph-transfer-filter";

export function graphTransactionsCsv(edge: GraphEdge, rows: readonly GraphTransaction[], annotations?: readonly CaseAnnotation[]) {
  return graphTransferRowsCsv(rows.map(tx => ({ edge, tx })), annotations);
}

export function graphTransferRowsCsv(rows: readonly { edge: GraphEdge; tx: GraphTransaction }[], annotations: readonly CaseAnnotation[] = []) {
  const header = ["chain", "asset", "sender", "recipient", "tx_id", "time_utc", "amount", "amount_units", "event_count", "explorer_url", "checked_at"];
  const estimates = rows.map(({ edge, tx }) => savedTransferEstimate(annotations, edge, tx));
  const hasEstimates = estimates.some(Boolean);
  if (hasEstimates) header.push("analyst_estimate_usd", "usd_rate", "rate_time_utc", "rate_source");
  const records = rows.map(({ edge, tx }, index) => {
    const estimate = estimates[index];
    const time = graphTxTime(tx);
    const units = graphTxUnits(tx, edge.asset)?.toString();
    const amount = units !== undefined && edge.asset ? graphDecimalAmount(units, edge.asset) : undefined;
    return [
      edge.asset === "BTC" ? "BTC" : edge.asset && "TRON", edge.asset,
      edge.source.replace(/^a:/, ""), edge.target.replace(/^a:/, ""), tx.txId,
      time === undefined ? undefined : new Date(time).toISOString(),
      amount, units, tx.eventCount ?? tx.indexedEvents?.length,
      edge.asset && transactionUrl({ txId: tx.txId, asset: edge.asset }), edge.checkedAt,
      ...(hasEstimates ? [estimate?.amount, estimate?.quote.rate, estimate?.quote.asOf, estimate?.quote.source] : []),
    ];
  });
  return "\uFEFF" + [header, ...records].map(row => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}
