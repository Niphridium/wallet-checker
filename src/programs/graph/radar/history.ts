import type { Counterparty, RiskFlag } from "@/lib/risk/types";
import type { HistoryChange } from "./changes";
import type { MonitoredWallet } from "./model";

/** A saved radar report of an address, as the radar lists it: the fields that decide whether two scores compare. */
export type RadarPoint = {
  id: string; generated_at: string; score: number | null; level: string | null; method: string | null;
  coverage: string | null; verdict: string | null; complete: boolean | null;
};
/** A radar address with its saved radar reports, newest first. */
export type RadarWallet = MonitoredWallet & { history: RadarPoint[] };
/** One check of the address card: the report `id` against the report before it (`previous`). */
export type HistoryEntry = HistoryChange & { id: string; previous: string; generated_at: string };
/** The address card (R2): the address, its checks of the last 30 days, and the factors and counterparties of its latest report. */
export type RadarCard = {
  wallet: RadarWallet;
  entries: HistoryEntry[];
  latest: { id: string; generated_at: string; flags: RiskFlag[]; counterparties: Counterparty[] } | null;
};

const DAY = 86_400_000;
/** The daily check runs within an hour of its slot: a report up to two hours past a window's start still counts as that day. */
const SLACK = 2 * 60 * 60 * 1000;

export function hasRadarScore(point: RadarPoint): point is RadarPoint & { score: number } {
  return point.complete === true && !!point.verdict && point.verdict !== "insufficient"
    && typeof point.score === "number" && Number.isFinite(point.score) && point.score >= 0 && point.score <= 100
    && Number.isFinite(Date.parse(point.generated_at));
}

/** Two points whose scores compare: both scored, with one methodology and one coverage. */
const comparable = (a: RadarPoint, b: RadarPoint) => hasRadarScore(a) && hasRadarScore(b) && !!a.method && a.method === b.method && a.coverage === b.coverage;
const byTime = (a: RadarPoint, b: RadarPoint) => Date.parse(a.generated_at) - Date.parse(b.generated_at) || a.id.localeCompare(b.id);
/** The newest report saved up to `time` whose score compares with `latest`: the score in effect then. */
const baselineAt = (history: RadarPoint[], latest: RadarPoint, time: number) =>
  history.filter(point => Date.parse(point.generated_at) <= time && comparable(point, latest)).sort((a, b) => byTime(b, a))[0];

/**
 * The points of the `days` up to `end` (the latest report, or the last full check), oldest first. The first is the report in
 * effect at the window's start, the one `radarComparison` takes, so a chart opens with the score the change counts from. A
 * missing value breaks the drawn line, including a change of methodology inside the window.
 */
export function radarTrend(history: RadarPoint[], latest: RadarPoint, days: number, end = Date.parse(latest.generated_at)) {
  const start = end - days * DAY;
  const last = Date.parse(latest.generated_at);
  const opening = baselineAt(history, latest, Math.min(start + SLACK, last));
  return history.filter(point => point === opening || Date.parse(point.generated_at) >= start && Date.parse(point.generated_at) <= last)
    .sort(byTime)
    .map(point => ({ id: point.id, time: Date.parse(point.generated_at), score: comparable(point, latest) ? point.score : null }));
}

/** The end of the address's windows: its last full check. Reports are saved only when something changed, so the latest may be older. */
export function radarEnd(wallet: Pick<RadarWallet, "last_checked_at">, latest: RadarPoint) {
  return Math.max(Date.parse(wallet.last_checked_at ?? "") || 0, Date.parse(latest.generated_at));
}

/**
 * The change of the score over the last `days` up to the last full check: the latest report against the newest comparable
 * report at the window's start. A window without a change is 0; without a comparable report there is no comparison.
 */
export function radarComparison(wallet: Pick<RadarWallet, "report_id" | "last_checked_at" | "history">, days: number) {
  const latest = wallet.history.find(point => point.id === wallet.report_id);
  if (!latest || !hasRadarScore(latest)) return {};
  const baseline = baselineAt(wallet.history, latest, Math.min(radarEnd(wallet, latest) - days * DAY + SLACK, Date.parse(latest.generated_at)));
  if (!baseline || !hasRadarScore(baseline)) return { latest };
  return { latest, baseline, delta: latest.score - baseline.score };
}

/** The UTC days of the last `days` up to `now`, oldest first, each with the addresses whose score rose that day. */
export function riseDays(wallets: Pick<RadarWallet, "id" | "history">[], now: number, days = 30) {
  const last = Math.floor(now / DAY) * DAY;
  const bars = Array.from({ length: days }, (_, index) => ({ day: new Date(last - (days - 1 - index) * DAY).toISOString().slice(0, 10), wallets: [] as string[] }));
  for (const wallet of wallets) {
    const points = wallet.history.filter(hasRadarScore).sort(byTime);
    for (let index = 1; index < points.length; index++) {
      const [before, after] = [points[index - 1], points[index]];
      const bar = bars.find(item => item.day === new Date(Date.parse(after.generated_at)).toISOString().slice(0, 10));
      if (bar && comparable(before, after) && after.score > before.score && !bar.wallets.includes(wallet.id)) bar.wallets.push(wallet.id);
    }
  }
  return bars;
}
