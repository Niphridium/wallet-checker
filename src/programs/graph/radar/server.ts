import "server-only";
import { walletKey } from "@/core/signals/model";
import type { Chain, Counterparty, RiskFlag, RiskReport } from "@/lib/risk/types";
import { storageClient } from "@/lib/storage/server";
import { historyEntry, reportChanges } from "./changes";
import { safeFailure } from "./failure";
import { radarEnd, type HistoryEntry, type RadarCard, type RadarPoint, type RadarWallet } from "./history";
import type { MonitoredWallet, RadarTask } from "./model";
import { riseReference, type ScorePoint } from "./rise";

const PAGE = 250;
/** The coverage of the radar's daily report (lib/risk/engine.ts): a full check of the same address is not radar history. */
const RADAR: NonNullable<RiskReport["coverage"]> = "monitoring_ofac_onchain";
/** The address card reads the checks of the last 30 days, at most 60, and the report before them. */
const CARD_DAYS = 30;
const CARD_CHECKS = 60;
const DAY = 86_400_000;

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

/**
 * The owner's radar addresses (all, or the one `only` names) with the open task of their signals and the saved radar reports
 * of each address, newest first: the rise table, the bars by day and the address card read them (R2). Only the owner's rows.
 */
export async function radarWallets(owner: string, only?: string): Promise<RadarWallet[]> {
  const db = storageClient();
  const { data, error } = await db.rpc("list_monitored_wallets", { p_owner: owner });
  if (error) throw error;
  const listed = (data as Omit<MonitoredWallet, "task">[]).filter(row => only === undefined || row.id === only)
    .map(row => ({ ...row, last_error: row.last_error ? safeFailure(row.last_error) : null }));
  const wallets = await withTasks(owner, listed);
  const history = new Map(wallets.map(wallet => [wallet.chain + ":" + wallet.address, [] as RadarPoint[]]));
  const addresses = [...new Set(wallets.map(wallet => wallet.address))];
  for (let from = 0; addresses.length; from += PAGE) {
    const { data: rows, error: readError } = await db.from("wallet_reports")
      .select("id,chain,address,generated_at,score:report->score,level:report->>level,method:report->>methodologyVersion,coverage:report->>coverage,verdict:report->>verdict,complete:report->complete")
      .eq("owner_id", owner).in("address", addresses).eq("report->>coverage", RADAR)
      .order("generated_at", { ascending: false }).order("id").range(from, from + PAGE - 1);
    if (readError) throw readError;
    for (const row of rows) history.get(row.chain + ":" + row.address)?.push({ id: row.id, generated_at: row.generated_at,
      score: typeof row.score === "number" ? row.score : null, level: row.level ?? null, method: row.method ?? null, coverage: row.coverage ?? null,
      verdict: row.verdict ?? null, complete: row.complete === true });
    if (rows.length < PAGE) break;
  }
  return wallets.map(wallet => ({ ...wallet, history: history.get(wallet.chain + ":" + wallet.address) ?? [] }));
}

/**
 * The address card (R2): each check of the last 30 days up to the last full check against the report before it, read from
 * the two saved reports (CA-8: a fall and new transfers are history; «почему вырос» is the newest rise), and the factors and
 * counterparties of the latest report. Null when the owner has no such radar address.
 */
export async function radarCard(owner: string, id: string): Promise<RadarCard | null> {
  const [wallet] = await radarWallets(owner, id);
  if (!wallet) return null;
  const db = storageClient();
  const newest = wallet.history[0];
  const start = newest ? radarEnd(wallet, newest) - CARD_DAYS * DAY : 0;
  const checks = Math.min(CARD_CHECKS, wallet.history.filter(point => Date.parse(point.generated_at) >= start).length);
  const ids = wallet.history.slice(0, checks + 1).map(point => point.id);
  let entries: HistoryEntry[] = [];
  if (ids.length > 1) {
    const { data, error } = await db.from("wallet_reports")
      .select("id,generated_at,score:report->score,level:report->>level,verdict:report->>verdict,complete:report->complete,methodologyVersion:report->>methodologyVersion,coverage:report->>coverage,flags:report->flags,personalMatches:report->personalMatches,evidence:report->evidence")
      .eq("owner_id", owner).in("id", ids);
    if (error) throw error;
    const rows = data as unknown as (RiskReport & { generated_at: string })[];
    const reports = ids.flatMap(key => rows.filter(row => row.id === key));
    entries = reports.slice(0, -1).map((current, index) => ({ id: current.id, previous: reports[index + 1].id, generated_at: current.generated_at,
      ...historyEntry(reports[index + 1], current) }));
  }
  let latest: RadarCard["latest"] = null;
  if (wallet.report_id) {
    const { data, error } = await db.from("wallet_reports").select("id,generated_at,flags:report->flags,counterparties:report->counterparties")
      .eq("owner_id", owner).eq("id", wallet.report_id).maybeSingle();
    if (error) throw error;
    const row = data as unknown as { id: string; generated_at: string; flags: RiskFlag[] | null; counterparties: Counterparty[] | null } | null;
    if (row) latest = { id: row.id, generated_at: row.generated_at,
      flags: (row.flags ?? []).map(({ code, source, severity, params }) => ({ code, source, severity, params })),
      counterparties: row.counterparties ?? [] };
  }
  return { wallet, entries, latest };
}
