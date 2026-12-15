import type { GraphEdge } from "./graph";
import { graphTxUnits } from "./graph-timeline";

export type GraphArrow = GraphEdge & { connectionId?: string; txId?: string };

export function transferArrowId(connectionId: string, txId: string) {
  return "tx:" + JSON.stringify([connectionId, txId]);
}

export function graphArrows(edges: GraphEdge[], individual: boolean): GraphArrow[] {
  if (!individual) return edges;
  return edges.flatMap(edge => {
    if (edge.kind !== "transfer" || !edge.transactions?.length) return [edge];
    return edge.transactions.map(tx => ({
      ...edge, id: transferArrowId(edge.id, tx.txId), connectionId: edge.id, txId: tx.txId,
      transactions: [tx], volumeUnits: graphTxUnits(tx, edge.asset)?.toString(),
      volume: Number.isFinite(tx.amount) && tx.amount >= 0 ? tx.amount : undefined,
    }));
  });
}
