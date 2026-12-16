import "server-only";
import { sourceFailure, type MonitorFailure } from "./failure";
import { refreshOfac } from "@/lib/ofac/runtime";
import { withPersonalMatches } from "@/lib/lists/server";
import { rejectUnlessCron } from "@/lib/cron-auth";
import { NextResponse } from "next/server";
import { reportDigest, storageClient, storageConfigured } from "@/lib/storage/server";
import { buildReport } from "@/lib/risk/engine";
import { monitorChanges } from "@/programs/graph/radar/server";
import { radarSignal } from "@/programs/graph/radar/signal";
import type { RiseReason } from "@/programs/graph/radar/rise";
import { monitorWindow } from "@/lib/monitor/schedule";
import type { RiskReport } from "@/lib/risk/types";
export async function runMonitorSchedule(request: Request, retries = false) {
  const rejected = rejectUnlessCron(request);
  if (rejected) return rejected;
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  // No monitor starts after 180 s of the 300 s function: one slow report (8 TronGrid rounds, up to 10 s of
  // queue and suspension waits each, plus the requests and the save) normally still fits. A run that is stopped anyway
  // keeps check_lease_until, so the retry cron picks the monitor up again.
  const deadline = Date.now() + 180_000;
  const db = storageClient();
  let ofac: unknown = "skipped";
  let snapshotCleanup = "skipped";
  let budgetCleanup = "skipped";
  let spaceNotices: unknown = "skipped";
  if (!retries) {
    try { ofac = await refreshOfac(); } catch { ofac = { error: "Refresh failed; previous snapshot retained" }; }
    const { error } = await db.from("wallet_check_snapshots").delete().lte("expires_at", new Date().toISOString());
    snapshotCleanup = error ? "failed" : "ok";
    // Guest network counts older than two days go (C-11 step 6); the daily pools stay.
    const { error: budgetError } = await db.rpc("core_budget_sweep", {});
    budgetCleanup = budgetError ? "failed" : "ok";
    // A part at 80 % of its cap: one notice a day in each owner's «Входящие» (C-39).
    const { data: opened, error: noticeError } = await db.rpc("core_space_notices", {});
    spaceNotices = noticeError ? "failed" : opened;
  }
  const now = new Date().toISOString();
  let due = db.from("wallet_monitors").select("id,owner_id,address,current_report_id")
    .eq("active", true).not("current_report_id", "is", null).lte("next_check_at", now);
  if (retries) due = due.or("last_error.not.is.null,check_lease_until.not.is.null");
  const { data: monitors, error } = await due.order("next_check_at").limit(20);
  if (error) return NextResponse.json({ error: "Storage read failed" }, { status: 503 });
  if (retries && monitors?.length) {
    try { ofac = await refreshOfac(); } catch { ofac = { error: "Refresh failed; previous snapshot retained" }; }
  }
  let checked = 0, failed = 0, changed = 0, signals = 0, capped = 0, retryWriteFailures = 0;
  for (const monitor of monitors ?? []) {
    if (Date.now() >= deadline) break;
    const lease = new Date(Date.now() + 10 * 60_000).toISOString();
    const { data: claimed, error: claimError } = await db.from("wallet_monitors")
      .update({ next_check_at: lease, check_lease_until: lease }).eq("id", monitor.id).eq("active", true).lte("next_check_at", now)
      .eq("current_report_id", monitor.current_report_id).select("id");
    if (claimError) { failed++; continue; }
    if (!claimed?.length) continue;
    const result = await finishCheck(monitor, lease);
    if (typeof result === "object") failed++;
    if (typeof result === "object" && result.reason === "retry") retryWriteFailures++;
    if (typeof result === "string" && result !== "stale") checked++;
    if (result === "changed" || result === "signal") changed++;
    if (result === "signal") signals++;
    if (result === "capped") capped++;
  }
  return NextResponse.json({ checked, failed, changed, signals, capped, ofac, snapshotCleanup, budgetCleanup, spaceNotices, retries, retryWriteFailures });
}

type MonitorClaim = { id: string; owner_id: string; address: string; current_report_id: string };

async function finishCheck(monitor: MonitorClaim, lease: string) {
  const db = storageClient();
  let reason: MonitorFailure = "sources";
  try {
    const report = await buildReport(monitor.address, { fresh: true, monitoring: true });
    if (!report.complete) {
      reason = sourceFailure(report);
      throw new Error("Incomplete sources");
    }
    reason = "lists";
    const current = await withPersonalMatches(monitor.owner_id, report);
    reason = "baseline";
    const { data: baseline, error: baselineError } = await db.from("wallet_reports").select("report").eq("id", monitor.current_report_id).eq("owner_id", monitor.owner_id).single();
    if (baselineError || !baseline) throw new Error("Baseline missing");
    reason = "compare";
    const changes = await monitorChanges(monitor, baseline.report as RiskReport, current);
    reason = "save";
    const digest = reportDigest(current);
    // A rise of risk goes to the core as a signal (ADR-047); the SQL saves the report and names it in the signal.
    const signal = radarSignal(current, changes.rise as RiseReason[] | undefined, monitor.current_report_id);
    const { data: outcome, error: finishError } = await db.rpc("finish_wallet_monitor_scheduled", {
      p_monitor: monitor.id, p_baseline: monitor.current_report_id, p_lease: lease,
      p_report: current, p_digest: digest, p_changes: changes,
      p_next: new Date(monitorWindow(Date.now() + 1, false).start).toISOString(), p_signal: signal,
    });
    if (finishError || typeof outcome !== "number") throw new Error("Could not finalize monitor");
    // 2: the signal was not saved (the daily allowance or space); nothing of the check is kept, the next run sends it again.
    return outcome < 0 ? "stale" : outcome === 2 ? "capped" : outcome === 1 ? (signal ? "signal" : "changed") : "unchanged";
  } catch {
    const { error: retryError } = await db.from("wallet_monitors").update({
      last_error: reason,
      next_check_at: new Date(monitorWindow(Date.now() + 1, true).start).toISOString(),
      check_lease_until: null,
    }).eq("id", monitor.id).eq("active", true).eq("next_check_at", lease).eq("check_lease_until", lease)
      .eq("current_report_id", monitor.current_report_id);
    return { reason: retryError ? "retry" as const : reason };
  }
}

export async function checkMonitorNow(owner: string, id: string, baseline: string, checkedAt: string) {
  const now = Date.now();
  const lease = new Date(now + 10 * 60_000).toISOString();
  // Compare the displayed result as well as the lease. An unchanged run can reuse the report ID.
  const { data, error } = await storageClient().from("wallet_monitors")
    .update({ next_check_at: lease, check_lease_until: lease })
    .eq("owner_id", owner).eq("id", id).eq("active", true).neq("next_check_at", "infinity")
    .eq("current_report_id", baseline).eq("last_checked_at", checkedAt)
    .or("check_lease_until.is.null,check_lease_until.lte." + new Date(now).toISOString())
    .select("id,owner_id,address,current_report_id").maybeSingle();
  if (error) throw error;
  return data ? finishCheck(data, lease) : "stale";
}
