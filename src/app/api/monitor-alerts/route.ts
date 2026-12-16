import { z } from "zod";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import type { CaseDocument } from "@/lib/cases/model";
import { ALERT_CLOSE_REASON_MAX, ALERT_HISTORY_PAGE_SIZE, ALERT_PAGE_SIZE, ALERT_STATUSES } from "@/lib/monitor/model";
import { buildCaseReportGraph } from "@/lib/risk/graph";
import { riseSignals } from "@/programs/graph/radar/signals";
import type { RiskReport } from "@/lib/risk/types";
import { storageClient } from "@/lib/storage/server";
import { chainLabel } from "@/lib/chains/chain";

const fields = "id,report_id,case_id,status,status_revision,close_reason,created_at,changes,monitor:wallet_monitors!inner(address,chain)";
const status = z.enum(ALERT_STATUSES);
const mutation = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("status"), id: z.uuid(), status,
    revision: z.number().int().min(0).max(2_147_483_647),
    reason: z.string().trim().min(1).max(ALERT_CLOSE_REASON_MAX).optional(),
  }),
  z.object({ action: z.literal("case"), id: z.uuid(), lang: z.enum(["ru", "en"]) }),
]);

export async function GET(request: Request) {
  return ownerRoute(request, "/api/monitor-alerts", async owner => {
    const search = new URL(request.url).searchParams;
    const filter = z.enum([...ALERT_STATUSES, "all"]).safeParse(search.get("status") ?? "new");
    const monitor = search.get("monitor");
    const alert = search.get("alert");
    const history = search.get("history");
    const page = Number(search.get("page") ?? 0);
    if (!filter.success || !Number.isSafeInteger(page) || page < 0 || page > 10000) return privateJson({ error: "invalid_alert" }, 400);
    if ([alert, monitor, history].some(id => id !== null && !z.uuid().safeParse(id).success)) return privateJson({ error: "invalid_alert" }, 400);
    if (filter.data === "all" && !monitor) return privateJson({ error: "invalid_alert" }, 400);
    const before = search.get("before");
    const beforeId = search.get("beforeId");
    if (before !== null || beforeId !== null) {
      if (!monitor || alert || history || page !== 0 || !z.iso.datetime({ offset: true }).safeParse(before).success || !z.uuid().safeParse(beforeId).success) {
        return privateJson({ error: "invalid_alert" }, 400);
      }
    }
    const db = storageClient();
    if (search.get("count") === "new") {
      const { count, error } = await riseSignals(db.from("wallet_monitor_events")
        .select("id,monitor:wallet_monitors!inner(id)", { count: "exact", head: true })
        .eq("owner_id", owner).eq("monitor.owner_id", owner).eq("status", "new"));
      if (error || count === null) throw new Error("alert_count");
      return privateJson({ count });
    }
    if (history) {
      const { data: item, error: alertError } = await db.from("wallet_monitor_events").select("id")
        .eq("id", history).eq("owner_id", owner).maybeSingle();
      if (alertError) throw alertError;
      if (!item) return privateJson({ error: "not_found" }, 404);
      const start = page * ALERT_HISTORY_PAGE_SIZE;
      const { data, error } = await db.from("wallet_monitor_alert_history").select("revision,previous_status,status,reason,changed_at")
        .eq("alert_id", history).eq("owner_id", owner).order("revision", { ascending: false }).range(start, start + ALERT_HISTORY_PAGE_SIZE);
      if (error) throw error;
      return privateJson({ history: data.slice(0, ALERT_HISTORY_PAGE_SIZE), more: data.length > ALERT_HISTORY_PAGE_SIZE });
    }
    const start = page * ALERT_PAGE_SIZE;
    let query = db.from("wallet_monitor_events").select(fields)
      .eq("owner_id", owner).eq("monitor.owner_id", owner);
    // The queue lists signals only; the address history ("all") and a link to one event show every event.
    if (alert) query = query.eq("id", alert);
    else if (filter.data !== "all") query = riseSignals(query.eq("status", filter.data));
    if (monitor) query = query.eq("monitor_id", monitor);
    if (before && beforeId) query = query.or(`created_at.lt.${before},and(created_at.eq.${before},id.lt.${beforeId})`);
    const { data, error } = await query.order("created_at", { ascending: false })
      .order("id", { ascending: false }).range(start, start + ALERT_PAGE_SIZE);
    if (error) throw error;
    return privateJson({ alerts: data.slice(0, ALERT_PAGE_SIZE), more: data.length > ALERT_PAGE_SIZE });
  });
}

export async function POST(request: Request) {
  return ownerRoute(request, "/api/monitor-alerts", async owner => {
    const parsed = mutation.safeParse(await readJsonBody(request));
    if (!parsed.success) return privateJson({ error: "invalid_alert" }, 400);
    const input = parsed.data;
    const db = storageClient();
    if (input.action === "status") {
      if ((input.status === "closed") !== Boolean(input.reason)) return privateJson({ error: "invalid_alert" }, 400);
      const { data, error } = await db.rpc("set_wallet_monitor_alert_status", {
        p_owner: owner, p_alert: input.id, p_revision: input.revision, p_status: input.status, p_reason: input.reason ?? null,
      });
      if (error) throw error;
      if (data === "ok") return privateJson({ ok: true });
      if (data === "conflict") return privateJson({ error: data }, 409);
      if (data === "not_found") return privateJson({ error: data }, 404);
      if (data === "invalid_alert") return privateJson({ error: data }, 400);
      throw new Error("Alert status update failed");
    }

    const { data: alert, error } = await db.from("wallet_monitor_events").select("id,case_id,report_id,created_at")
      .eq("id", input.id).eq("owner_id", owner).maybeSingle();
    if (error) throw error;
    if (!alert) return privateJson({ error: "not_found" }, 404);
    if (alert.case_id) return privateJson({ id: alert.case_id });
    const { data: saved, error: reportError } = await db.from("wallet_reports").select("report")
      .eq("id", alert.report_id).eq("owner_id", owner).maybeSingle();
    if (reportError) throw reportError;
    if (!saved) return privateJson({ error: "not_found" }, 404);
    const report = saved.report as RiskReport;
    const { address, chain, generatedAt } = report;
    const title = `${input.lang === "ru" ? "Сигнал" : "Signal"} ${chainLabel(chain)} · ${address}`.slice(0, 100);
    const document: CaseDocument = {
      title, notes: "", addresses: [{ address, chain }], positions: {},
      snapshots: [{ id: alert.report_id, address, chain, checkedAt: generatedAt, graph: buildCaseReportGraph(report) }],
      monitorAlert: { id: alert.id, at: alert.created_at },
    };
    const { data: caseId, error: caseError } = await db.rpc("open_wallet_monitor_case", {
      p_owner: owner, p_event: input.id, p_document: document,
    });
    if (caseError) throw caseError;
    return caseId ? privateJson({ id: caseId }) : privateJson({ error: "not_found" }, 404);
  });
}
