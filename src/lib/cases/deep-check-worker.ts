import "server-only";
import { readCase } from "@/lib/cases/server";
import { buildDeepReport } from "@/lib/risk/engine";
import type { RiskReport } from "@/lib/risk/types";
import { storageClient } from "@/lib/storage/server";
import type { CollectedTransfer, DeepCheckJob, HistoryCursor } from "./deep-check-jobs";

export const activeDeepCheckStates = ["queued", "collect", "analyze", "save"];
export const deepCheckJobFields = "id,address,chain,state,history_period,resume_of,checkpoint_count,version,partial,error_code,created_at,updated_at";

type Claimed = DeepCheckJob & { history_cutoff: string; checkpoint_step: number; checkpoint_rows: CollectedTransfer[]; history_cursor?: HistoryCursor; lease_id: string; case_id: string; owner_id: string };

export async function processDeepCheck(id: string) {
  const db = storageClient();
  const { data, error } = await db.rpc("claim_wallet_deep_check", { p_id: id });
  if (error) throw error;
  if (!data) return;
  const job = data as Claimed;
  async function phase(state: "analyze" | "save") {
    const { error } = await db.from("wallet_deep_check_jobs").update({ state, updated_at: new Date().toISOString() })
      .eq("id", job.id).eq("lease_id", job.lease_id).gt("lease_until", new Date().toISOString());
    if (error) throw error;
  }
  async function finish(report: RiskReport | null, code: string | null) {
    const { error } = await db.rpc("finish_wallet_deep_check", {
      p_id: job.id, p_lease: job.lease_id, p_report: report, p_error: code,
    });
    if (error) throw error;
  }
  const view = await readCase(job.owner_id, job.case_id, undefined, false);
  if (!view) return;
  const previous = view.document.deepChecks?.find(check => check.id === job.id);
  if (previous) return finish(previous, null);
  if (!view.document.addresses.some(entry => entry.address === job.address && entry.chain === job.chain)) {
    return finish(null, "invalid_address");
  }
  // Older stopped jobs kept the visible evidence but no provider cursor. Rebuild and verify it once.
  let legacyBoundary = !job.history_cursor && job.resume_of ? job.checkpoint_step : 0;
  let analyzing: Promise<unknown> = Promise.resolve();
  let lostLease = false;
  let checkpointFailure: Error | undefined;
  let report: RiskReport;
  try {
    report = { ...await buildDeepReport(job.address, job.chain, () => {
      if (checkpointFailure) throw checkpointFailure;
      if (legacyBoundary) throw new Error("history_changed");
      analyzing = phase("analyze").catch(() => {});
    }, async (step, rows, cursor) => {
      try {
        if (legacyBoundary && step >= legacyBoundary) {
          const same = step === legacyBoundary && rows.length === job.checkpoint_rows.length && rows.every((row, i) => {
            const old = job.checkpoint_rows[i];
            return old.txId === row.txId && old.timestamp === row.timestamp && old.eventIndex === row.eventIndex &&
              old.direction === row.direction && old.amountUnits === row.amountUnits && old.from === row.from && old.to === row.to;
          });
          if (!same) throw new Error("history_changed");
          legacyBoundary = 0;
        }
        const result = await db.rpc("save_wallet_history_page", { p_cursor: cursor, p_id: job.id, p_lease: job.lease_id, p_step: step, p_rows: rows });
        if (result.error) throw result.error;
        if (!result.data) {
          lostLease = true;
          throw new Error("Collection ended");
        }
      } catch (error) {
        checkpointFailure = error instanceof Error ? error : new Error("Collection checkpoint unavailable");
        throw checkpointFailure;
      }
    }, { cutoff: Date.parse(job.history_cutoff), ...(job.history_period && { from: Date.parse(job.history_period.from) }), resumed: Boolean(job.resume_of), cursor: job.history_cursor }), id: job.id,
      ...(job.history_period && { historyPeriod: job.history_period }),
      ...(job.resume_of && { continuedCollection: { stoppedRunId: job.resume_of, historyCutoff: job.history_cutoff } }),
    };
  } catch (error) {
    await analyzing;
    if (lostLease) return;
    const reason = checkpointFailure ?? error;
    const code = reason instanceof Error && ["history_changed", "history_unavailable", "history_window_limit", "history_rate_limit"].includes(reason.message) ? reason.message : "unavailable";
    return finish(null, code);
  }
  await analyzing;
  await phase("save");
  return finish(report, null);
}

export async function processDeepChecks(ids: string[], deadline = Infinity) {
  for (const id of ids) {
    if (Date.now() >= deadline) break;
    try { await processDeepCheck(id); }
    catch { console.error("Deep check worker could not finish a job"); }
  }
}
