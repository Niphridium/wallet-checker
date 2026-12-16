import type { RiskReport } from "@/lib/risk/types";

export function reportChanges(previous: RiskReport, current: RiskReport) {
  const riskKey = (r: RiskReport) => JSON.stringify(r.flags
    .filter(f => f.severity !== "info")
    .map(f => [f.code, f.severity, f.params.name])
    .sort((a, b) => String(a).localeCompare(String(b))));
  const changes: Record<string, unknown> = {};
  const comparable = previous.complete && current.complete && previous.verdict !== "insufficient" && current.verdict !== "insufficient"
    && !!previous.methodologyVersion && previous.methodologyVersion === current.methodologyVersion
    && Number.isFinite(previous.score) && Number.isFinite(current.score);
  if (previous.coverage === current.coverage && (riskKey(previous) !== riskKey(current) || previous.verdict !== current.verdict
    || previous.level !== current.level || (comparable && previous.score !== current.score))) {
    changes.risk = { before: previous.level, after: current.level, score: current.score, ...(comparable ? { previousScore: previous.score } : {}) };
  }
  const personalKey = (r: RiskReport) => JSON.stringify((r.personalMatches ?? [])
    .map(m => [m.address, m.category, m.label, m.reason, m.source])
    .sort((a, b) => String(a).localeCompare(String(b))));
  if (personalKey(previous) !== personalKey(current)) {
    changes.personalLists = { before: previous.personalMatches?.length ?? 0, after: current.personalMatches?.length ?? 0 };
  }
  const seen = new Set(previous.evidence?.map(e => e.txId));
  const newTransactions = [...new Set(current.evidence?.filter(e => !seen.has(e.txId)).map(e => e.txId))];
  if (newTransactions.length) changes.transactions = newTransactions;
  return changes;
}
