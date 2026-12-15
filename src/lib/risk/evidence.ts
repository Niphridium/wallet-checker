import type { RiskEvidence, TransactionEvidence } from "./types";

/** Zero-based positions in the immutable report transaction array. */
export function counterpartyTransactions(addresses: string[], indexes: ReadonlyMap<string, number[]>): RiskEvidence {
  return {
    kind: "transactions",
    indexes: [...new Set(addresses.flatMap(address => indexes.get(address) ?? []))].sort((a, b) => a - b),
  };
}

export function transactionUrl(evidence: { txId: string; asset: TransactionEvidence["asset"] | "TRX" }): string {
  const txId = encodeURIComponent(evidence.txId);
  return evidence.asset === "BTC"
    ? `https://blockstream.info/tx/${txId}`
    : `https://tronscan.org/#/transaction/${txId}`;
}
