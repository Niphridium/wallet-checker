import { z } from "zod";
import { buildReport } from "@/lib/risk/engine";
import { monitorLimitError, startMonitor } from "@/lib/monitor/server";
import { withPersonalMatches } from "@/lib/lists/server";
import { NextResponse } from "next/server";
import { requestOwner, saveReport, storageClient, storageConfigured } from "@/lib/storage/server";
import { resolveSubmittedReport } from "@/lib/storage/check-snapshots";
import type { RiskReport } from "@/lib/risk/types";
import { clientIp, rateLimit } from "@/lib/rate-limit";
export async function GET(request: Request) {
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const owner = await requestOwner(request);
  if (!owner) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const db = storageClient();
  const selected = z.uuid().safeParse(new URL(request.url).searchParams.get("report"));
  const [reports, monitors, events, ofac, requested, cases, newAlerts] = await Promise.all([
    db.from("wallet_reports").select("id,address,chain,generated_at,digest,report").eq("owner_id", owner.id).order("created_at", { ascending: false }).limit(30),
    db.from("wallet_monitors").select("id,address,chain,active,last_checked_at,last_error").eq("owner_id", owner.id).neq("next_check_at", "infinity").order("created_at", { ascending: false }),
    db.from("wallet_monitor_events").select("id,monitor_id,report_id,changes,created_at").eq("owner_id", owner.id).order("created_at", { ascending: false }).limit(30),
    db.from("wallet_source_snapshots").select("fetched_at,last_attempt_at,last_error,payload->publishDate").eq("id","ofac").maybeSingle(),
    selected.success ? db.from("wallet_reports").select("id,address,chain,generated_at,digest,report")
      .eq("owner_id", owner.id).eq("id", selected.data).maybeSingle() : { data: null, error: null },
    db.from("wallet_cases").select("id,title,current_version,updated_at").eq("owner_id", owner.id).order("updated_at", { ascending: false }).limit(4),
    db.from("wallet_monitor_events").select("id", { count: "exact", head: true }).eq("owner_id", owner.id).eq("status", "new"),
  ]);
  if ([reports,monitors,events,requested].some(r => r.error)) return NextResponse.json({ error: "Storage read failed" }, { status: 503 });
  return NextResponse.json({
    reports: reports.data, monitors: monitors.data, events: events.data, ofac: ofac.data, requestedReport: requested.data,
    cases: cases.error ? null : cases.data, newAlertCount: newAlerts.error ? null : newAlerts.count,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
export async function POST(request: Request) {
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  if (!rateLimit(`account:${clientIp(request.headers)}`, 10).ok) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const owner = await requestOwner(request);
  if (!owner) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const text = await request.text();
  if (text.length > 300_000) return NextResponse.json({ error: "Report too large" }, { status: 413 });
  try {
    const body = JSON.parse(text) as { action: string; checkId?: unknown; report?: RiskReport; signature?: string; monitorId?: string };
    const db = storageClient();
    if (body.action === "stop" && body.monitorId) {
      const { error } = await db.from("wallet_monitors").update({ active: false }).eq("id", body.monitorId).eq("owner_id", owner.id);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }
    if (!["save", "monitor"].includes(body.action)) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    const snapshot = await resolveSubmittedReport(body);
    if (!snapshot) return NextResponse.json({ error: "Snapshot unavailable" }, { status: "checkId" in body ? 404 : 400 });
    if (body.action === "monitor") {
      const report = await buildReport(snapshot.address, { fresh: true, monitoring: true });
      if (!report.complete) return NextResponse.json({ error: "Monitoring sources are temporarily unavailable" }, { status: 503 });
      const { data: id, error } = await startMonitor(owner.id, await withPersonalMatches(owner.id, report));
      if (monitorLimitError(error)) return NextResponse.json({ error: "Maximum 5 active monitors" }, { status: 400 });
      if (error) throw error;
      return NextResponse.json({ id });
    }
    const id = await saveReport(owner.id, await withPersonalMatches(owner.id, snapshot));
    return NextResponse.json({ id });
  } catch { return NextResponse.json({ error: "Could not save report" }, { status: 503 }); }
}
