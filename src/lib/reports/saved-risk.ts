import type { Chain, RiskLevel, RiskReport } from "@/lib/risk/types";
import { transactionHash } from "../transactions/model";
export { transactionHash } from "../transactions/model";

export const directions = ["all", "incoming", "outgoing"] as const;
export type ReportDirection = typeof directions[number];

export type SavedRiskSummary = {
  id: string;
  chain: Chain;
  address: string;
  generated_at: string;
  level: RiskLevel | null;
  score: number | null;
  complete: boolean | null;
};

export type SavedRiskSnapshot = { id: string; generated_at: string; digest: string; report: RiskReport };

export function savedTransactions(report: RiskReport, direction: ReportDirection, hash?: string) {
  return (Array.isArray(report.evidence) ? report.evidence : []).filter(tx =>
    typeof tx?.txId === "string" && transactionHash.test(tx.txId)
    && (!hash || tx.txId.toLowerCase() === hash.toLowerCase())
    && (direction === "all" || tx.direction === direction));
}
