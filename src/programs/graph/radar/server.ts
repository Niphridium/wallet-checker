import "server-only";
import type { MonitorAlert } from "@/lib/monitor/model";
import type { RiskReport } from "@/lib/risk/types";
import { storageClient } from "@/lib/storage/server";
import { reportChanges } from "./changes";
import { riseReference, type ScorePoint } from "./rise";
import { riseSignals } from "./signals";

const PAGE = 250;

/**
 * Changes of a radar check. The reference score is the lowest comparable score among the address's saved reports since
 * the monitor's last rise signal, or since the address was added (CA-7). Reports are saved only when something changed,
 * so every distinct score is there; an incomplete check is never saved.
 */
export async function monitorChanges(monitor: { id: string; owner_id: string }, previous: RiskReport, current: RiskReport) {
  const db = storageClient();
  const { data: signal, error: signalError } = await riseSignals(db.from("wallet_monitor_events").select("created_at")
    .eq("owner_id", monitor.owner_id).eq("monitor_id", monitor.id)).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (signalError) throw signalError;
  let since: string | undefined = signal?.created_at;
  if (!since) {
    const { data: added, error } = await db.from("wallet_monitors").select("created_at")
      .eq("owner_id", monitor.owner_id).eq("id", monitor.id).single();
    if (error) throw error;
    since = added.created_at as string;
  }
  const points: ScorePoint[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("wallet_reports")
      .select("score:report->score,methodologyVersion:report->>methodologyVersion,coverage:report->>coverage,verdict:report->>verdict,complete:report->complete")
      .eq("owner_id", monitor.owner_id).eq("chain", current.chain).eq("address", current.address).gte("created_at", since)
      .order("created_at").order("id").range(from, from + PAGE - 1);
    if (error) throw error;
    points.push(...data);
    if (data.length < PAGE) break;
  }
  return reportChanges(previous, current, riseReference(points, previous, current));
}

/** The radar list counts and links only signals; events without a rise of risk stay in the address history. */
export async function withRiseSignals<Wallet extends { id: string }>(owner: string, wallets: Wallet[]) {
  const latest = new Map<string, Pick<MonitorAlert, "id" | "status" | "created_at">>();
  const unread = new Map<string, number>();
  for (let from = 0; wallets.length; from += PAGE) {
    const { data, error } = await riseSignals(storageClient().from("wallet_monitor_events").select("id,monitor_id,status,created_at")
      .eq("owner_id", owner).in("monitor_id", wallets.map(wallet => wallet.id)))
      .order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, from + PAGE - 1);
    if (error) throw error;
    for (const { monitor_id, ...alert } of data) {
      if (!latest.has(monitor_id)) latest.set(monitor_id, alert);
      if (alert.status === "new") unread.set(monitor_id, (unread.get(monitor_id) ?? 0) + 1);
    }
    if (data.length < PAGE) break;
  }
  return wallets.map(wallet => ({ ...wallet, new_alerts: unread.get(wallet.id) ?? 0, latest_alert: latest.get(wallet.id) ?? null }));
}
