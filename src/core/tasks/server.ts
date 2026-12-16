import "server-only";
import type { CaseDocument } from "@/lib/cases/model";
import type { Lang } from "@/lib/i18n";
import { buildCaseReportGraph } from "@/lib/risk/graph";
import type { RiskReport } from "@/lib/risk/types";
import { storageClient } from "@/lib/storage/server";
import { readSignal } from "@/core/signals/model";
import { LEGACY_PAGE, readLegacyAlert } from "./legacy";
import { TASK_PAGE, taskTitle, taskWallet, type CaseTask, type Task, type TaskKind, type TaskPage, type TaskState, type TaskView } from "./model";

/**
 * Tasks of the signed-in owner (20261217030000_core_signals_tasks.sql). Every call names the owner; the functions read and
 * change only that owner's rows and write the journal row of a change themselves.
 */

export type TaskFilter = { state?: TaskState; kind?: TaskKind; priority?: Task["priority"]; caseId?: string; source?: string;
  before?: { at: string; id: string } };

/** One page of 30, newest first, with the counts by state and the badge; `next` continues below the last row. */
export async function listTasks(owner: string, filter: TaskFilter): Promise<TaskPage> {
  const { data, error } = await storageClient().rpc("list_core_tasks", {
    p_owner: owner, p_state: filter.state ?? null, p_kind: filter.kind ?? null, p_priority: filter.priority ?? null,
    p_case: filter.caseId ?? null, p_source: filter.source ?? null, p_before: filter.before?.at ?? null,
    p_before_id: filter.before?.id ?? null, p_limit: TASK_PAGE + 1,
  });
  if (error) throw error;
  const page = data as Omit<TaskPage, "next">;
  const rows = page.rows.slice(0, TASK_PAGE);
  const last = rows.at(-1);
  return { ...page, rows, next: page.rows.length > TASK_PAGE && last ? `${last.created_at}~${last.id}` : null };
}

/** What needs the owner now: the number of the top bar (05-app.md, «Входящие»). */
export async function inboxBadge(owner: string) {
  const { data, error } = await storageClient().rpc("core_inbox_badge", { p_owner: owner });
  if (error) throw error;
  return Number(data);
}

/** One task with up to 150 of its signals (exact text and sum) and its journal rows; null when it is not the owner's. */
export async function readTask(owner: string, id: string): Promise<TaskView | null> {
  const { data, error } = await storageClient().rpc("read_core_task", { p_owner: owner, p_task: id });
  if (error) throw error;
  return (data as TaskView | null) ?? null;
}

/** The task that holds a signal (cases cite signals by id); null when the signal is not the owner's. */
export async function signalTask(owner: string, signal: string) {
  const { data, error } = await storageClient().from("core_signals").select("task_id").eq("owner_id", owner).eq("id", signal).maybeSingle();
  if (error) throw error;
  return (data?.task_id as string | undefined) ?? null;
}

/**
 * The tasks that hold signals with these repeat keys (at most 45, one market file): key → task. A key that is not the
 * owner's is missing from the answer.
 */
export async function signalTasks(owner: string, keys: readonly string[]): Promise<Map<string, string>> {
  if (!keys.length) return new Map();
  const { data, error } = await storageClient().from("core_signals").select("dedupe_key, task_id").eq("owner_id", owner).in("dedupe_key", [...keys]);
  if (error) throw error;
  return new Map((data ?? []).map(row => [row.dedupe_key as string, row.task_id as string]));
}

/**
 * Radar signals from before the move that are no signal of C2 (read_legacy_alerts): those of one wallet key, newest
 * first, 30 a page with one more to tell that there is more; or the one with an id a case cites.
 */
export async function legacyAlerts(owner: string, query: { wallet: string; page: number } | { alert: string }) {
  const { data, error } = await storageClient().rpc("read_legacy_alerts", {
    p_owner: owner, p_wallet: "wallet" in query ? query.wallet : null, p_alert: "alert" in query ? query.alert : null,
    p_offset: "page" in query ? query.page * LEGACY_PAGE : 0,
  });
  if (error) throw error;
  return ((data ?? []) as unknown[]).map(readLegacyAlert).filter(alert => alert !== null);
}

/** Signals a new case keeps as evidence: the newest 20 of the task, with their exact text and sum. */
const CASE_SIGNALS = 20;

/**
 * The first version of a case opened from a task: the task's title, the wallet of its signals with the report of the newest
 * signal as the attached check, and the signals themselves as evidence (kind `signal`). An own task and a market task open
 * a case with the title only: a market situation becomes evidence of a case in MS3.
 */
export async function taskCaseDocument(owner: string, view: TaskView, lang: Lang): Promise<CaseDocument> {
  const title = Array.from(taskTitle(view.task, lang)).slice(0, 100).join("");
  const wallet = taskWallet(view.task);
  const signals = view.signals.slice(0, CASE_SIGNALS);
  const document: CaseDocument = { title, notes: "", addresses: wallet ? [wallet] : [], positions: {}, snapshots: [] };
  if (!wallet || !signals.length) return document;
  document.signals = signals.map(({ id, received_at, sha256, body }) => ({ id, receivedAt: received_at, sha256, body }));
  const first = readSignal(signals[0]).envelope;
  const report = first?.source === "monitor" ? first.sourceRef.id : undefined;
  if (!report) return document;
  const { data, error } = await storageClient().from("wallet_reports").select("report").eq("owner_id", owner).eq("id", report).maybeSingle();
  if (error) throw error;
  const saved = data?.report as RiskReport | undefined;
  if (saved && saved.chain === wallet.chain && saved.address === wallet.address) {
    document.snapshots = [{ id: report, address: saved.address, chain: saved.chain, checkedAt: saved.generatedAt, graph: buildCaseReportGraph(saved) }];
  }
  return document;
}

/** Up to 100 tasks of one case, oldest first (read_case_tasks). */
export async function caseTasks(owner: string, caseId: string): Promise<CaseTask[]> {
  const { data, error } = await storageClient().rpc("read_case_tasks", { p_owner: owner, p_case: caseId });
  if (error) throw error;
  return (data ?? []) as CaseTask[];
}
