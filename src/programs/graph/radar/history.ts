import type { MonitoredWallet } from "./model";

export type RadarPoint = {
  id: string; generated_at: string; score: number | null; method: string | null;
  coverage: string | null; verdict: string | null; complete: boolean | null;
};
export type RadarWallet = Pick<MonitoredWallet, "id" | "chain" | "address" | "label" | "active" | "report_id" | "level"> & { monitored: boolean; history: RadarPoint[] };

export function hasRadarScore(point: RadarPoint): point is RadarPoint & {score:number} {
  return point.complete === true && !!point.verdict && point.verdict !== "insufficient"
    && typeof point.score === "number" && Number.isFinite(point.score) && point.score >= 0 && point.score <= 100
    && Number.isFinite(Date.parse(point.generated_at));
}

// A missing value breaks the drawn line, including a change of methodology inside the window.
export function radarTrend(history: RadarPoint[], latest: RadarPoint, days: number) {
  const end = Date.parse(latest.generated_at);
  const start = end - days * 86_400_000;
  return history.filter(point => Date.parse(point.generated_at) >= start && Date.parse(point.generated_at) <= end)
    .sort((a,b) => Date.parse(a.generated_at) - Date.parse(b.generated_at) || a.id.localeCompare(b.id))
    .map(point => ({
      id: point.id,
      time: Date.parse(point.generated_at),
      score: hasRadarScore(point) && latest.method && latest.coverage && point.method === latest.method && point.coverage === latest.coverage ? point.score : null,
    }));
}

export function radarComparison(wallet: RadarWallet, days: number | null) {
  const latest = wallet.history.find(point => point.id === wallet.report_id);
  if (!latest || !hasRadarScore(latest)) return {};
  if (!latest.method || !latest.coverage) return { latest };
  const before = Date.parse(latest.generated_at);
  const cutoff = days === null ? before : before - days * 86400000;
  const candidates = wallet.history.filter(point => Date.parse(point.generated_at) < before && Date.parse(point.generated_at) <= cutoff)
    .sort((a, b) => Date.parse(b.generated_at) - Date.parse(a.generated_at) || a.id.localeCompare(b.id));
  const comparable = (point: RadarPoint) => hasRadarScore(point) && point.method === latest.method && point.coverage === latest.coverage;
  const baseline = (days === null ? candidates.reverse() : candidates).find(comparable);
  if (!baseline) return { latest };
  return { latest, baseline, delta: latest.score! - baseline.score! };
}
