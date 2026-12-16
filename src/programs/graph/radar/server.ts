import "server-only";
import { walletKey } from "@/core/signals/model";
import type { RadarTask } from "@/lib/monitor/model";
import type { Chain, RiskReport } from "@/lib/risk/types";
import { storageClient } from "@/lib/storage/server";
import { reportChanges } from "./changes";
import { riseReference, type ScorePoint } from "./rise";

const PAGE = 250;

/**
 * Changes of a radar check. The reference score is the lowest comparable score among the address's saved reports since
 * the last radar signal of the wallet, or since the address was added (CA-7). Reports are saved only when something
 * changed, so every distinct score is there; an incomplete check is never saved.
 */
export async function monitorChanges(monitor: { id: string; owner_id: string }, previous: RiskReport, current: RiskReport) {
  const db = storageClient();
  const { data: signal, error: signalError } = await db.from("core_signals").select("received_at")
    .eq("owner_id", monitor.owner_id).eq("source", "monitor").eq("group_key", walletKey(current.chain, current.address))
    .order("received_at", { ascending: false }).limit(1).maybeSingle();
  if (signalError) throw signalError;
  let since: string | undefined = signal?.received_at;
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

/** Each radar address with the open task of its signals in «Входящие», if there is one (the newest). */
export async function withTasks<Wallet extends { chain: Chain; address: string }>(owner: string, wallets: Wallet[]) {
  const open = new Map<string, RadarTask>();
  const keys = wallets.map(wallet => walletKey(wallet.chain, wallet.address));
  if (keys.length) {
    const { data, error } = await storageClient().from("core_tasks").select("id,origin_ref,state,signal_count,updated_at")
      .eq("owner_id", owner).eq("kind", "triage").eq("source", "monitor").neq("state", "done").in("origin_ref", keys)
      .order("created_at", { ascending: false });
    if (error) throw error;
    for (const { origin_ref, ...task } of data) if (!open.has(origin_ref)) open.set(origin_ref, task);
  }
  return wallets.map((wallet, index) => ({ ...wallet, task: open.get(keys[index]) ?? null }));
}
