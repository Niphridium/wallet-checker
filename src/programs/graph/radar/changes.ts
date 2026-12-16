import type { RiskReport } from "@/lib/risk/types";
import { riskRise, sameScale } from "./rise";

/** What changed since the previous radar check: the address history. `rise` holds the reasons of a signal (ADR-047). */
export function reportChanges(previous: RiskReport, current: RiskReport, baseline: number | null) {
  const riskKey = (r: RiskReport) => JSON.stringify(r.flags
    .filter(f => f.severity !== "info")
    .map(f => [f.code, f.severity, f.params.name])
    .sort((a, b) => String(a).localeCompare(String(b))));
  const changes: Record<string, unknown> = {};
  const comparable = sameScale(previous, current);
  if (previous.coverage === current.coverage && (riskKey(previous) !== riskKey(current) || previous.verdict !== current.verdict
    || previous.level !== current.level || (comparable && previous.score !== current.score))) {
    changes.risk = { before: previous.level, after: current.level, score: current.score, ...(comparable ? { previousScore: previous.score } : {}) };
  }
  // Scores of different methodologies are not compared; the entry moves the next comparison to the new methodology.
  if ((previous.methodologyVersion ?? null) !== (current.methodologyVersion ?? null)) {
    changes.methodology = { before: previous.methodologyVersion ?? null, after: current.methodologyVersion ?? null };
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
  const rise = riskRise(previous, current, baseline);
  if (rise) changes.rise = rise;
  return changes;
}
