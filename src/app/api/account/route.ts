import { withPersonalMatches } from "@/lib/lists/server";
import { NextResponse } from "next/server";
import { requestOwner, saveReport, storageClient, storageConfigured, verifyReport } from "@/lib/storage/server";
import type { RiskReport } from "@/lib/risk/types";
import { clientIp, rateLimit } from "@/lib/rate-limit";
export async function GET(request: Request) {
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const owner = await requestOwner(request);
  if (!owner) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const db = storageClient();
  const [reports, monitors, events, ofac] = await Promise.all([
    db.from("wallet_reports").select("id,address,chain,generated_at,digest,report").eq("owner_id", owner.id).order("created_at", { ascending: false }).limit(30),
    db.from("wallet_monitors").select("id,address,chain,active,last_checked_at,last_error").eq("owner_id", owner.id).order("created_at", { ascending: false }),
    db.from("wallet_monitor_events").select("id,monitor_id,report_id,changes,created_at").eq("owner_id", owner.id).order("created_at", { ascending: false }).limit(30),
    db.from("wallet_source_snapshots").select("fetched_at,last_attempt_at,last_error,payload->publishDate").eq("id","ofac").maybeSingle(),
  ]);
  if ([reports,monitors,events].some(r => r.error)) return NextResponse.json({ error: "Storage read failed" }, { status: 503 });
  return NextResponse.json({ reports: reports.data, monitors: monitors.data, events: events.data, ofac: ofac.data }, { headers: { "Cache-Control": "private, no-store" } });
}
export async function POST(request: Request) {
  if (!storageConfigured()) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  if (!rateLimit(`account:${clientIp(request.headers)}`, 10).ok) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const owner = await requestOwner(request);
  if (!owner) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const text = await request.text();
  if (text.length > 300_000) return NextResponse.json({ error: "Report too large" }, { status: 413 });
  try {
    const body = JSON.parse(text) as { action: string; report: RiskReport; signature: string; monitorId?: string };
    const db = storageClient();
    if (body.action === "stop" && body.monitorId) {
      const { error } = await db.from("wallet_monitors").update({ active: false }).eq("id", body.monitorId).eq("owner_id", owner.id);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }
    if (!["save", "monitor"].includes(body.action) || !verifyReport(body.report, body.signature)) return NextResponse.json({ error: "Report expired. Recheck the address." }, { status: 400 });
    if (body.action === "monitor") {
      const { count, error } = await db.from("wallet_monitors").select("id", { count: "exact", head: true }).eq("owner_id", owner.id).eq("active", true);
      if (error) throw error;
      if ((count ?? 0) >= 5) return NextResponse.json({ error: "Maximum 5 active monitors" }, { status: 400 });
      if (!body.report.complete) return NextResponse.json({ error: "Recheck before starting monitoring" }, { status: 400 });
    }
    const id = await saveReport(owner.id, await withPersonalMatches(owner.id, body.report));
    if (body.action === "monitor") {
      const { error } = await db.from("wallet_monitors").upsert({ owner_id: owner.id, address: body.report.address, chain: body.report.chain, current_report_id: id, active: true, last_checked_at: body.report.generatedAt, next_check_at: new Date(Date.now() + 86400_000).toISOString(), last_error: null }, { onConflict: "owner_id,chain,address" });
      if (error) throw error;
    }
    return NextResponse.json({ id });
  } catch { return NextResponse.json({ error: "Could not save report" }, { status: 503 }); }
}
