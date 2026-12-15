import "server-only";
import { savedTransactions, type SavedRiskSnapshot } from "@/lib/reports/saved-risk";

export function integrationReport({ id, generated_at, digest, report }: SavedRiskSnapshot) {
  const scored = report.verdict !== "insufficient";
  const { facts } = report;
  return {
    snapshotId: id, generatedAt: generated_at, digest,
    chain: report.chain, address: report.address, methodologyVersion: report.methodologyVersion ?? null,
    risk: { score: scored ? report.score : null, level: scored ? report.level : null, verdict: report.verdict, complete: report.complete },
    factors: report.flags.map(({ code, source, severity }) => ({ code, source, severity })),
    coverage: {
      profile: report.coverage ?? null, historyStatus: facts.historyStatus ?? null,
      transfersAnalyzed: facts.transfersAnalyzed, windowTruncated: facts.windowTruncated,
      windowFrom: facts.windowFrom ?? null, windowTo: facts.windowTo ?? null,
      sources: report.sources.map(({ id, status }) => ({ id, status })),
    },
    transactions: savedTransactions(report, "all").map(tx => ({
      txId: tx.txId, timestamp: tx.timestamp ?? null, direction: tx.direction,
      asset: tx.asset, amount: tx.amount, amountUnits: tx.amountUnits ?? null, eventIndex: tx.eventIndex ?? null,
      from: tx.from, to: tx.to, attribution: tx.attribution,
      transfers: tx.transfers?.map(({ from, to, amount }) => ({ from, to, amount })) ?? [],
    })),
  };
}
