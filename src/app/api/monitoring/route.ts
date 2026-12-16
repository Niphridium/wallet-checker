import { z } from "zod";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { validateAddress } from "@/lib/chains/address";
import { withPersonalMatches } from "@/lib/lists/server";
import { buildReport } from "@/lib/risk/engine";
import { storageClient } from "@/lib/storage/server";
import { sourceFailure } from "@/programs/graph/radar/failure";
import { checkMonitorNow } from "@/programs/graph/radar/run-schedule";
import { radarCard, radarWallets } from "@/programs/graph/radar/server";
import { monitorLimitError, startMonitor } from "@/programs/graph/radar/start";
import { limitReply, reserveOwner } from "@/shared/budget/budget";

export const maxDuration = 120;

const label = z.string().trim().max(60).transform(value => value || null);
const id = z.uuid();
const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), address: z.string().trim().min(1).max(100), label: label.optional() }),
  z.object({ action: z.literal("check"), id, baseline: z.uuid(), checkedAt: z.iso.datetime({ offset: true }) }).strict(),
  z.object({ action: z.literal("rename"), id, label }),
  z.object({ action: z.enum(["pause", "resume", "archive"]), id }),
]);

/**
 * GET: the owner's radar addresses with their open task and radar history (the rise table and the bars, R2); `?wallet=` one
 * address card; `?address=` whether an address is on the radar. Every read is the owner's own rows.
 */
export async function GET(request: Request) {
  return ownerRoute(request, "/api/monitoring", async owner => {
    const query = new URL(request.url).searchParams;
    const address = query.get("address");
    if (address !== null) {
      const wallet = address.length <= 100 ? await validateAddress(address) : undefined;
      if (!wallet?.ok) return privateJson({ error: "invalid_address" }, 400);
      const { data, error } = await storageClient().from("wallet_monitors").select("id,active")
        .eq("owner_id", owner).eq("chain", wallet.chain).eq("address", wallet.address).neq("next_check_at", "infinity").maybeSingle();
      if (error) throw error;
      return privateJson({ monitor: data ? { id: data.id, active: data.active } : null });
    }
    if (query.has("wallet")) {
      const id = z.uuid().safeParse(query.get("wallet"));
      const card = id.success ? await radarCard(owner, id.data) : null;
      return card ? privateJson(card) : privateJson({ error: "not_found" }, 404);
    }
    // Signals of a rise wait in «Входящие» (ADR-047): each address shows its open task there.
    return privateJson({ wallets: await radarWallets(owner) });
  });
}

export async function POST(request: Request) {
  return ownerRoute(request, "/api/monitoring", async owner => {
    const parsed = mutation.safeParse(await readJsonBody(request));
    if (!parsed.success) return privateJson({ error: "invalid_input" }, 400);
    const input = parsed.data;
    const db = storageClient();
    if (input.action === "check") {
      // A check now builds a report from the sources: one unit of the owner pool (C-11, C-35).
      const refused = await reserveOwner();
      if (refused) return limitReply(refused);
      const result = await checkMonitorNow(owner, input.id, input.baseline, input.checkedAt);
      if (result === "stale") return privateJson({ error: "monitor_stale" }, 409);
      if (typeof result === "object") return privateJson({ error: "monitor_failed", reason: result.reason }, 503);
      // The rise was found but its signal was not saved (the daily allowance or space): a clear refusal, the notice is in «Входящие».
      if (result === "capped") return privateJson({ error: "signals_capped" }, 409);
      return privateJson({ ok: true, changed: result !== "unchanged", signal: result === "signal" });
    }
    if (input.action === "add") {
      const wallet = await validateAddress(input.address);
      if (!wallet.ok) return privateJson({ error: "invalid_address" }, 400);
      const { data: existing, error: lookupError } = await db.from("wallet_monitors").select("active,current_report_id")
        .eq("owner_id", owner).eq("chain", wallet.chain).eq("address", wallet.address).maybeSingle();
      if (lookupError) throw lookupError;
      if (existing?.active && existing.current_report_id) return privateJson({ ok: true });
      const { count, error: countError } = await db.from("wallet_monitors")
        .select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("active", true);
      if (countError) throw countError;
      if ((count ?? 0) >= 5 && !existing?.active) return privateJson({ error: "monitor_limit" }, 409);
      const refused = await reserveOwner();
      if (refused) return limitReply(refused);

      let report;
      try { report = await buildReport(wallet.address, { fresh: true, monitoring: true }); }
      catch { return privateJson({ error: "provider_error" }, 503); }
      if (!report.complete) return privateJson({ error: "provider_error", reason: sourceFailure(report) }, 503);

      const { error } = await startMonitor(owner, await withPersonalMatches(owner, report), input.label);
      if (monitorLimitError(error)) return privateJson({ error: "monitor_limit" }, 409);
      if (error) throw error;
      return privateJson({ ok: true });
    }

    const patch = input.action === "rename" ? { label: input.label }
      : input.action === "archive" ? { active: false, next_check_at: "infinity", check_lease_until: null }
      : input.action === "resume" ? { active: true }
      : { active: false, check_lease_until: null };
    let update = db.from("wallet_monitors").update(patch).eq("owner_id", owner).eq("id", input.id);
    if (input.action !== "archive") update = update.neq("next_check_at", "infinity");
    const { data, error } = await update.select("id").maybeSingle();
    if (monitorLimitError(error)) return privateJson({ error: "monitor_limit" }, 409);
    if (error) throw error;
    return data ? privateJson({ ok: true }) : privateJson({ error: "not_found" }, 404);
  });
}
