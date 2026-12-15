import { safeFailure, sourceFailure } from "@/lib/monitor/failure";
import { z } from "zod";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { validateAddress } from "@/lib/chains/address";
import { withPersonalMatches } from "@/lib/lists/server";
import { checkMonitorNow } from "@/lib/monitor/run-schedule";
import { monitorLimitError, startMonitor } from "@/lib/monitor/server";
import { buildReport } from "@/lib/risk/engine";
import { rateLimit } from "@/lib/rate-limit";
import { storageClient } from "@/lib/storage/server";

export const maxDuration = 120;

const label = z.string().trim().max(60).transform(value => value || null);
const id = z.uuid();
const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), address: z.string().trim().min(1).max(100), label: label.optional() }),
  z.object({ action: z.literal("check"), id, baseline: z.uuid(), checkedAt: z.iso.datetime({ offset: true }) }).strict(),
  z.object({ action: z.literal("rename"), id, label }),
  z.object({ action: z.enum(["pause", "resume", "archive"]), id }),
]);

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const address = new URL(request.url).searchParams.get("address");
    if (address !== null) {
      const wallet = address.length <= 100 ? await validateAddress(address) : undefined;
      if (!wallet?.ok) return caseResponse({ error: "invalid_address" }, 400);
      const { data, error } = await storageClient().from("wallet_monitors").select("id,active")
        .eq("owner_id", owner).eq("chain", wallet.chain).eq("address", wallet.address).neq("next_check_at", "infinity").maybeSingle();
      if (error) throw error;
      return caseResponse({ monitor: data ? { id: data.id, active: data.active } : null });
    }
    const { data, error } = await storageClient().rpc("list_monitored_wallets", { p_owner: owner });
    if (error) throw error;
    return caseResponse({ wallets: data.map((row: { last_error: string | null }) => ({
      ...row, last_error: row.last_error ? safeFailure(row.last_error) : null,
    })) });
  });
}

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const parsed = mutation.safeParse(await caseBody(request));
    if (!parsed.success) return caseResponse({ error: "invalid_input" }, 400);
    const input = parsed.data;
    const db = storageClient();
    if (input.action === "check") {
      if (!rateLimit(`monitor-check:${owner}`, 6).ok) return caseResponse({ error: "rate_limit" }, 429);
      const result = await checkMonitorNow(owner, input.id, input.baseline, input.checkedAt);
      if (result === "stale") return caseResponse({ error: "monitor_stale" }, 409);
      if (typeof result === "object") return caseResponse({ error: "monitor_failed", reason: result.reason }, 503);
      return caseResponse({ ok: true, changed: result === "changed" });
    }
    if (input.action === "add") {
      const wallet = await validateAddress(input.address);
      if (!wallet.ok) return caseResponse({ error: "invalid_address" }, 400);
      const { data: existing, error: lookupError } = await db.from("wallet_monitors").select("active,current_report_id")
        .eq("owner_id", owner).eq("chain", wallet.chain).eq("address", wallet.address).maybeSingle();
      if (lookupError) throw lookupError;
      if (existing?.active && existing.current_report_id) return caseResponse({ ok: true });
      const { count, error: countError } = await db.from("wallet_monitors")
        .select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("active", true);
      if (countError) throw countError;
      if ((count ?? 0) >= 5 && !existing?.active) return caseResponse({ error: "monitor_limit" }, 409);
      if (!rateLimit(`monitor-add:${owner}`, 6).ok) return caseResponse({ error: "rate_limit" }, 429);

      let report;
      try { report = await buildReport(wallet.address, { fresh: true, monitoring: true }); }
      catch { return caseResponse({ error: "provider_error" }, 503); }
      if (!report.complete) return caseResponse({ error: "provider_error", reason: sourceFailure(report) }, 503);

      const { error } = await startMonitor(owner, await withPersonalMatches(owner, report), input.label);
      if (monitorLimitError(error)) return caseResponse({ error: "monitor_limit" }, 409);
      if (error) throw error;
      return caseResponse({ ok: true });
    }

    const patch = input.action === "rename" ? { label: input.label }
      : input.action === "archive" ? { active: false, next_check_at: "infinity", check_lease_until: null }
      : input.action === "resume" ? { active: true }
      : { active: false, check_lease_until: null };
    let update = db.from("wallet_monitors").update(patch).eq("owner_id", owner).eq("id", input.id);
    if (input.action !== "archive") update = update.neq("next_check_at", "infinity");
    const { data, error } = await update.select("id").maybeSingle();
    if (monitorLimitError(error)) return caseResponse({ error: "monitor_limit" }, 409);
    if (error) throw error;
    return data ? caseResponse({ ok: true }) : caseResponse({ error: "not_found" }, 404);
  });
}
