import { refreshOfac } from "@/lib/ofac/runtime";
import { withPersonalMatches } from "@/lib/lists/server";
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { storageClient, storageConfigured, saveReport } from "@/lib/storage/server";
import { buildReport } from "@/lib/risk/engine";
import { reportChanges } from "@/lib/storage/changes";
import type { RiskReport } from "@/lib/risk/types";
export const maxDuration = 300;
export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET ? `Bearer ${process.env.CRON_SECRET}` : "";
  const supplied = request.headers.get("authorization") ?? "";
  if (!expected || supplied.length !== expected.length || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const deadline = Date.now() + 240_000;
  let ofac: unknown;
  try { ofac = await refreshOfac(); } catch { ofac = { error: "Refresh failed; previous snapshot retained" }; }
  const db = storageClient();
  const now = new Date().toISOString();
  const { data: monitors, error } = await db.from("wallet_monitors").select("id,owner_id,address,current_report_id").eq("active", true).lte("next_check_at", now).order("next_check_at").limit(20);
  if (error) return NextResponse.json({ error: "Storage read failed" }, { status: 503 });
  let checked = 0, failed = 0, changed = 0;
  for (const monitor of monitors ?? []) {
    if (Date.now() >= deadline) break;
    const { data: claimed } = await db.from("wallet_monitors").update({ next_check_at: new Date(Date.now() + 86400_000).toISOString() }).eq("id", monitor.id).eq("active", true).lte("next_check_at", now).select("id");
    if (!claimed?.length) continue;
    try {
      const current = await withPersonalMatches(monitor.owner_id, await buildReport(monitor.address, { fresh: true }));
      if (!current.complete) throw new Error("Incomplete sources");
      const { data: baseline, error: baselineError } = await db.from("wallet_reports").select("report").eq("id", monitor.current_report_id).eq("owner_id", monitor.owner_id).single();
      if (baselineError || !baseline) throw new Error("Baseline missing");
      const changes = reportChanges(baseline.report as RiskReport, current);
      if (Object.keys(changes).length) {
        const id = await saveReport(monitor.owner_id, current);
        const { error: eventError } = await db.from("wallet_monitor_events").insert({ owner_id: monitor.owner_id, monitor_id: monitor.id, report_id: id, changes });
        if (eventError) throw eventError;
        const { error: updateError } = await db.from("wallet_monitors").update({ current_report_id: id }).eq("id", monitor.id);
        if (updateError) throw updateError;
        changed++;
      }
      const { error: doneError } = await db.from("wallet_monitors").update({ last_checked_at: current.generatedAt, last_error: null }).eq("id", monitor.id);
      if (doneError) throw doneError;
      checked++;
    } catch {
      failed++;
      await db.from("wallet_monitors").update({ last_error: "Check failed; previous report retained" }).eq("id", monitor.id);
    }
  }
  return NextResponse.json({ checked, failed, changed, ofac });
}
