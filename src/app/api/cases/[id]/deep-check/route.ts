import { storageClient } from "@/lib/storage/server";
import { z } from "zod";
import { CASE_LIMITS } from "@/lib/cases/model";
import { caseBody, caseRequest, caseResponse, commitCase, readCase } from "@/lib/cases/server";
import type { DeepCheckEvent } from "@/lib/cases/deep-check-stream";
import { rateLimit } from "@/lib/rate-limit";
import { buildDeepReport } from "@/lib/risk/engine";

export const maxDuration = 120;

import { deepCheckRunInput, checkInputError } from "@/lib/cases/check-request";
type Context = { params: Promise<{ id: string }> };

function stream(run: (emit: (step: DeepCheckEvent) => void) => Promise<void>) {
  const encoder = new TextEncoder();
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval>;
  const body = new ReadableStream({
    start(controller) {
      const emit = (event: DeepCheckEvent) => {
        if (!closed) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      heartbeat = setInterval(() => controller.enqueue(encoder.encode(": keep-alive\n\n")), 12_000);
      void run(emit).catch(() => emit({ step: "error", code: "unavailable" })).finally(() => {
        clearInterval(heartbeat);
        if (!closed) controller.close();
      });
    },
    cancel() {
      closed = true;
      clearInterval(heartbeat);
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
}

export async function POST(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return caseResponse({ error: "not_found" }, 404);
    const parsed = deepCheckRunInput.safeParse(await caseBody(request));
    if (!parsed.success) return caseResponse({ error: checkInputError(parsed.error) }, 400);
    const { address, runId, period } = parsed.data;
    const view = await readCase(owner, id, undefined, false);
    if (!view) return caseResponse({ error: "not_found" }, 404);
    const previous = view.document.deepChecks?.find(report => report.id === runId);
    if (previous) {
      if (previous.address !== address || previous.historyPeriod?.from !== period?.from || previous.historyPeriod?.to !== period?.to) return caseResponse({ error: "invalid_address" }, 400);
      return stream(async emit => emit({ step: "saved", version: view.version, partial: !previous.complete }));
    }
    if (view.item.closed || view.item.archived) return caseResponse({ error: "case_locked" }, 409);
    const selected = view.document.addresses.find(entry => entry.address === address);
    if (!selected) return caseResponse({ error: "invalid_address" }, 400);
    if ((view.document.deepChecks?.length ?? 0) >= CASE_LIMITS.deepChecks) return caseResponse({ error: "deep_check_limit" }, 409);
    const limit = rateLimit(`deep-check:${owner}`, 4);
    if (!limit.ok) return caseResponse({ error: "rate_limit" }, 429, { "Retry-After": String(limit.retryAfter) });

    const db = storageClient();
    const leaseId = crypto.randomUUID();
    const { error } = await db.from("wallet_case_stream_leases").insert({ id: leaseId, case_id: id, owner_id: owner });
    if (error) throw error;

    return stream(async emit => {
      try {
        emit({ step: "collect" });
        const scope = period && { from: Date.parse(period.from), cutoff: Math.min(Date.now(), Date.parse(period.to + "T23:59:59.999Z")) };
        const report = { ...await buildDeepReport(address, selected.chain, () => emit({ step: "analyze" }), undefined, scope),
          id: runId, ...(period && { historyPeriod: period }) };
        emit({ step: "save" });
        for (let attempt = 0; attempt < 4; attempt++) {
          const latest = await readCase(owner, id, undefined, false);
          if (!latest) return emit({ step: "error", code: "not_found" });
          const deepChecks = latest.document.deepChecks ?? [];
          const existing = deepChecks.find(entry => entry.id === runId);
          if (existing) {
            if (existing.address !== address || existing.historyPeriod?.from !== period?.from || existing.historyPeriod?.to !== period?.to) return emit({ step: "error", code: "invalid_address" });
            return emit({ step: "saved", version: latest.version, partial: !existing.complete });
          }
          if (!latest.document.addresses.some(entry => entry.address === address)) {
            return emit({ step: "error", code: "invalid_address" });
          }
          if (deepChecks.length >= CASE_LIMITS.deepChecks) return emit({ step: "error", code: "deep_check_limit" });
          const document = { ...latest.document, deepChecks: [...deepChecks, report] };
          // Leave room for the case metadata and later edits within the response size limit.
          if (Buffer.byteLength(JSON.stringify(document)) > 3 * 1024 * 1024) return emit({ step: "error", code: "case_size" });
          const version = await commitCase(owner, id, latest.version, document);
          if (version > 0) return emit({ step: "saved", version, partial: !report.complete });
          if (!version) return emit({ step: "error", code: "not_found" });
        }
        emit({ step: "error", code: "conflict" });
      } finally {
        await db.from("wallet_case_stream_leases").delete().eq("id", leaseId).eq("owner_id", owner);
      }
    });
  });
}
