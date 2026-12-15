import type { RiskReport } from "./types";

export const metrics = ["score", "highFlags", "counterparties"] as const;
export type Metric = typeof metrics[number];
export type Condition = { metric: Metric; minimum: number };
export type RuleSet = { match: "any" | "all"; conditions: Condition[] };
export const defaultRules: RuleSet = { match: "any", conditions: [{ metric: "score", minimum: 70 }] };

export function validRules(value: unknown): value is RuleSet {
  if (!value || typeof value !== "object" || !("match" in value) || !("conditions" in value)) return false;
  return Object.keys(value).length === 2 && (value.match === "all" || value.match === "any") && Array.isArray(value.conditions)
    && value.conditions.length > 0 && value.conditions.length <= metrics.length
    && value.conditions.every(c => c && typeof c === "object" && Object.keys(c).length === 2 && metrics.includes(c.metric) && Number.isSafeInteger(c.minimum)
      && c.minimum >= 0 && c.minimum <= (c.metric === "score" ? 100 : Number.MAX_SAFE_INTEGER))
    && new Set(value.conditions.map(c => c.metric)).size === value.conditions.length;
}

export function decisionFacts(report: RiskReport): Record<Metric, number | null> {
  return {
    score: report.verdict === "insufficient" || !Number.isFinite(report.score) ? null : report.score,
    highFlags: report.flags?.filter(flag => flag.severity === "high").length ?? null,
    counterparties: report.counterparties?.length ?? null,
  };
}

export function runRules(rules: RuleSet, facts: Record<Metric, number | null>) {
  if (!validRules(rules)) throw new Error("invalid_rules");
  const trace = rules.conditions.map(condition => {
    const actual = facts[condition.metric];
    return { ...condition, actual, hit: actual === null ? null : actual >= condition.minimum };
  });
  const hits = trace.map(row => row.hit);
  const decisive = rules.match === "any";
  const hit = hits.includes(decisive) ? decisive : hits.includes(null) ? null : !decisive;
  return { trace, hit };
}

export type RuleVersion = { id: string; title: string; rules: RuleSet; created_at: string };
export type RuleTrial = ReturnType<typeof runRules>;
export type HistoryInput = Record<Metric, number | null> & { id: string; chain: string; address: string; generated_at: string };
export type RuleTask = {
  id: string; owner_id: string; reviewer_id: string; created_at: string;
  decision: "cleared" | "escalated" | null; decision_note: string | null; decided_at: string | null;
  evidence: { title: string; chain: string; address: string; digest: string; match: RuleSet["match"]; trial: RuleTrial };
};

export function compareRules(before: RuleSet, after: RuleSet, inputs: HistoryInput[]) {
  return inputs.map(input => ({
    id: input.id, chain: input.chain, address: input.address,
    before: runRules(before, input).hit, after: runRules(after, input).hit,
  }));
}

export function sameRules(a: RuleSet, b: RuleSet) {
  return a.match === b.match && a.conditions.length === b.conditions.length &&
    a.conditions.every((c, i) => c.metric === b.conditions[i].metric && c.minimum === b.conditions[i].minimum);
}
