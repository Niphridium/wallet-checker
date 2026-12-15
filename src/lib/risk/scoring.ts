import type { RiskFlag, RiskLevel, Severity } from "./types";
export const WEIGHT: Record<Severity, number> = { info: 0, low: 15, medium: 45, high: 90 };

export function levelFromScore(score: number): RiskLevel {
  if (score >= 70) return "high";
  if (score >= 35) return "medium";
  return "low";
}

/** Самый тяжёлый флаг задаёт базу, остальные добавляют понемногу. */
export function scoreFromFlags(flags: RiskFlag[]): number {
  return scoreFromWeights(flags.map(f => WEIGHT[f.severity]));
}

export function scoreFromWeights(values: number[]): number {
  const weights = values.filter(w => w > 0).sort((a, b) => b - a);
  if (!weights.length) return 0;
  const [top, ...rest] = weights;
  return Math.min(100, Math.round(top + rest.reduce((s, w) => s + w * 0.15, 0)));
}

