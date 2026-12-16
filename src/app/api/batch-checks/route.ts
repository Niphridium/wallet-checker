import type { Chain } from "@/lib/risk/types";
import { createHash } from "node:crypto";
import { z } from "zod";
import { parseBatchCsv } from "@/lib/batch/input";
import { batchCsv, type Batch, type BatchRow, type BatchSummary } from "@/lib/batch/model";
import { ownerActionRoute, ownerRoute, parseJsonText, privateJson } from "@/lib/api/owner-route";
import { href, isLang } from "@/lib/i18n";
import { withPersonalMatches } from "@/lib/lists/server";
import { buildReport } from "@/lib/risk/engine";
import type { RiskReport } from "@/lib/risk/types";
import { reportDigest, storageClient } from "@/lib/storage/server";
import { limitReply, reserveOwner } from "@/shared/budget/budget";

export const maxDuration = 300;

const batchFields = "id,row_count,created_at";
const rowFields = "position,address,chain,state,duplicate_of,error_code,report_id,score,level,verdict,checked_at";
const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), id: z.uuid(), text: z.string() }),
  z.object({ action: z.literal("step"), id: z.uuid() }),
]);

type Claim = { state: "not_found" | "done" | "report_limit" }
  | { state: "waiting"; retry_at: string }
  | { state: "running"; position: number; address: string; chain: Chain; lease_id: string };

async function readBatch(owner: string, id: string): Promise<Batch | null> {
  const db = storageClient();
  const { data: batch, error } = await db.from("wallet_check_batches").select(batchFields)
    .eq("id", id).eq("owner_id", owner).maybeSingle<BatchSummary>();
  if (error) throw error;
  if (!batch) return null;
  const { data: rows, error: rowsError } = await db.from("wallet_check_batch_rows").select(rowFields)
    .eq("batch_id", id).order("position");
  if (rowsError) throw rowsError;
  return { ...batch, rows: rows as BatchRow[] };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "csv" ? "csv" : "json";
  return ownerRoute(request, { path: "/api/batch-checks", action: format }, async owner => {
    const batchId = url.searchParams.get("batch");
    if (batchId === null) {
      const { data: batches, error } = await storageClient().from("wallet_check_batches").select(batchFields)
        .eq("owner_id", owner).order("created_at", { ascending: false }).limit(30);
      if (error) throw error;
      return privateJson({ batches });
    }
    if (!z.uuid().safeParse(batchId).success) return privateJson({ error: "invalid_batch" }, 400);
    const batch = await readBatch(owner, batchId);
    if (!batch) return privateJson({ error: "not_found" }, 404);
    if (format === "json") return privateJson({ batch });
    const language = url.searchParams.get("lang") ?? undefined;
    const lang = isLang(language) ? language : "en";
    // Next.js can build Request.url from the listening address instead of the browser's host.
    url.host = request.headers.get("host") ?? url.host;
    return new Response(batchCsv(batch.rows, id => new URL(href(`/risk-reports?report=${id}`, lang), url.origin).toString()), {
      headers: {
        "Cache-Control": "private, no-store", "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="wallet-batch-${batchId}.csv"`,
      },
    });
  });
}

export async function POST(request: Request) {
  // A CSV import needs a fresher code than a step; the wrapper reads the action only after sign-in (L-1).
  return ownerActionRoute(request, "/api/batch-checks", 400_000, text => {
    const parsed = mutation.safeParse(parseJsonText(text));
    return parsed.success ? parsed.data : privateJson({ error: "invalid_batch" }, 400);
  }, async (owner, input) => {
    const { action, id } = input;
    const db = storageClient();
    if (action === "start") {
      const csv = await parseBatchCsv(input.text);
      if ("error" in csv) return privateJson({ error: csv.error }, 400);
      const digest = createHash("sha256").update(JSON.stringify(csv.rows)).digest("hex");
      const { data, error } = await db.rpc("create_wallet_check_batch", {
        p_owner: owner, p_batch: id, p_digest: digest, p_rows: csv.rows,
      });
      if (error) throw error;
      if (data === "conflict") return privateJson({ error: "conflict" }, 409);
      if (data !== "ok") throw new Error("Batch creation returned an unexpected result");
      return privateJson({ batch: await readBatch(owner, id) }, 201);
    }

    // Each step checks one row against the sources: one unit of the owner pool (C-11).
    const refused = await reserveOwner();
    if (refused) return limitReply(refused);
    const { data, error } = await db.rpc("claim_wallet_check_batch_row", { p_owner: owner, p_batch: id });
    if (error) throw error;
    const claim = data as Claim;
    if (claim.state === "not_found") return privateJson({ error: "not_found" }, 404);
    if (claim.state === "report_limit") return privateJson({ error: "report_limit" }, 409);
    if (claim.state === "waiting") return privateJson({ state: claim.state, retryAt: claim.retry_at });
    if (claim.state === "done") return privateJson({ state: "done", batch: await readBatch(owner, id) });
    if (claim.state !== "running") throw new Error("Batch claim returned an unexpected result");
    let report: RiskReport | null = null;
    try {
      const checked = await buildReport(claim.address, { fresh: true, monitoring: true });
      report = await withPersonalMatches(owner, checked);
    } catch { /* A provider or lookup failure belongs to this row. */ }
    const finished = await db.rpc("finish_wallet_check_batch_row", {
      p_owner: owner, p_batch: id, p_position: claim.position, p_lease: claim.lease_id,
      p_report: report, p_digest: report && reportDigest(report),
    });
    if (finished.error) throw finished.error;
    if (finished.data === "report_limit") return privateJson({ error: "report_limit" }, 409);
    if (finished.data !== "ok" && finished.data !== "stale") throw new Error("Batch completion returned an unexpected result");
    return privateJson({ state: finished.data === "stale" ? "stale" : "progress", batch: await readBatch(owner, id) });
  });
}
