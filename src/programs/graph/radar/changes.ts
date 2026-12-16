import type { RiskFlag, RiskLevel, RiskReport } from "@/lib/risk/types";
import { riseReasons, riskRise, sameScale, type RiseReason } from "./rise";

/** What changed since the previous radar check: the address history. `rise` holds the reasons of a signal (ADR-047). */
export type ReportChanges = {
  risk?: { before: RiskLevel; after: RiskLevel; score: number; previousScore?: number };
  methodology?: { before: string | null; after: string | null };
  personalLists?: { before: number; after: number };
  transactions?: string[];
  rise?: RiseReason[];
};

export function reportChanges(previous: RiskReport, current: RiskReport, baseline: number | null): ReportChanges {
  const riskKey = (r: RiskReport) => JSON.stringify(r.flags
    .filter(f => f.severity !== "info")
    .map(f => [f.code, f.severity, f.params.name])
    .sort((a, b) => String(a).localeCompare(String(b))));
  const changes: ReportChanges = {};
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

/** One entry of the address card's history (R2, CA-8): the changes of a check, how many transfers are new, and why the risk rose. */
export type HistoryChange = Omit<ReportChanges, "transactions" | "rise"> & { transactions?: number; rise: RiseReason[]; flags: RiskFlag[] };

/**
 * What changed between two saved reports of an address, read again from the reports: the history does not depend on what a
 * check wrote at the time. `flags` are the current report's flags behind the rise, without their evidence.
 */
export function historyEntry(previous: RiskReport, current: RiskReport): HistoryChange {
  const { risk, methodology, personalLists, transactions } = reportChanges(previous, current, null);
  const rise = riseReasons(previous, current);
  const codes = new Set(rise.flatMap(reason => reason.kind === "flag" || reason.kind === "list" ? [reason.code] : []));
  return { ...(risk && { risk }), ...(methodology && { methodology }), ...(personalLists && { personalLists }),
    ...(transactions && { transactions: transactions.length }), rise,
    flags: current.flags.filter(flag => codes.has(flag.code)).map(({ code, source, severity, params }) => ({ code, source, severity, params })) };
}
