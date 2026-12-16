import { z } from "zod";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { buildReport } from "@/lib/risk/engine";
import { monitorLimitError, startMonitor } from "@/lib/monitor/server";
import { withPersonalMatches } from "@/lib/lists/server";
import { saveReport, storageClient } from "@/lib/storage/server";
import { resolveSubmittedReport } from "@/lib/storage/check-snapshots";
import { clientIp, rateLimit, LIMITS } from "@/lib/rate-limit";
import { riseSignals } from "@/programs/graph/radar/signals";

const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("stop"), monitorId: z.uuid() }),
  z.object({ action: z.enum(["save", "monitor"]), checkId: z.string().max(100) }),
]);

export async function GET(request: Request) {
  return ownerRoute(request, "/api/account", async owner => {
    const db = storageClient();
    const selected = z.uuid().safeParse(new URL(request.url).searchParams.get("report"));
    const [reports, monitors, events, ofac, requested, cases, newAlerts] = await Promise.all([
      // The list shows verdict, level and score; the complete report is read only for the one that is opened.
      db.from("wallet_reports").select("id,address,chain,generated_at,digest,verdict:report->verdict,level:report->level,score:report->score")
        .eq("owner_id", owner).order("created_at", { ascending: false }).limit(30),
      db.from("wallet_monitors").select("id,address,chain,active,last_checked_at,last_error").eq("owner_id", owner).neq("next_check_at", "infinity").order("created_at", { ascending: false }),
      db.from("wallet_monitor_events").select("id,monitor_id,report_id,changes,created_at").eq("owner_id", owner).order("created_at", { ascending: false }).limit(30),
      db.from("wallet_source_snapshots").select("fetched_at,last_attempt_at,last_error,payload->publishDate").eq("id", "ofac").maybeSingle(),
      selected.success ? db.from("wallet_reports").select("id,address,chain,generated_at,digest,report")
        .eq("owner_id", owner).eq("id", selected.data).maybeSingle() : { data: null, error: null },
      db.from("wallet_cases").select("id,title,current_version,updated_at").eq("owner_id", owner).order("updated_at", { ascending: false }).limit(4),
      riseSignals(db.from("wallet_monitor_events").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("status", "new")),
    ]);
    if ([reports, monitors, events, requested].some(r => r.error)) return privateJson({ error: "unavailable" }, 503);
    return privateJson({
      reports: reports.data?.map(({ verdict, level, score, ...row }) => ({ ...row, report: { verdict, level, score } })),
      monitors: monitors.data, events: events.data, ofac: ofac.data, requestedReport: requested.data,
      cases: cases.error ? null : cases.data, newAlertCount: newAlerts.error ? null : newAlerts.count,
    });
  });
}

export async function POST(request: Request) {
  if (!rateLimit(`account:${clientIp(request.headers)}`, LIMITS.accountWrite).ok) return privateJson({ error: "rate_limit" }, 429);
  return ownerRoute(request, "/api/account", async owner => {
    const text = await request.text();
    if (text.length > 10_000) return privateJson({ error: "too_large" }, 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { body = null; }
    const parsed = Action.safeParse(body);
    if (!parsed.success) return privateJson({ error: "invalid_input" }, 400);
    const input = parsed.data;
    if (input.action === "stop") {
      const { error } = await storageClient().from("wallet_monitors").update({ active: false }).eq("id", input.monitorId).eq("owner_id", owner);
      if (error) throw error;
      return privateJson({ ok: true });
    }
    const snapshot = await resolveSubmittedReport(input.checkId);
    if (!snapshot) return privateJson({ error: "snapshot_unavailable" }, 404);
    if (input.action === "monitor") {
      const report = await buildReport(snapshot.address, { fresh: true, monitoring: true });
      if (!report.complete) return privateJson({ error: "Monitoring sources are temporarily unavailable" }, 503);
      const { data: id, error } = await startMonitor(owner, await withPersonalMatches(owner, report));
      if (monitorLimitError(error)) return privateJson({ error: "Maximum 5 active monitors" }, 400);
      if (error) throw error;
      return privateJson({ id });
    }
    return privateJson({ id: await saveReport(owner, await withPersonalMatches(owner, snapshot)) });
  });
}
