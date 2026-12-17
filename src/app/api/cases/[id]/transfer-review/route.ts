import { createHash } from "node:crypto";
import { z } from "zod";
import { buildCaseGraph, isCopied, type TransferDecision } from "@/lib/cases/model";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { caseTooLarge, commitCase, readCase } from "@/lib/cases/server";
import { fetchSolidReceipt } from "@/lib/tron/client";
import { matchTronReceipt } from "@/lib/tron/receipt-proof.cjs";

const input = z.object({
  baseVersion: z.number().int().positive(), txId: z.string().regex(/^[0-9a-f]{64}$/),
  eventIndex: z.number().int().nonnegative(), mode: z.enum(["follow_up", "verify"]),
  note: z.string().trim().min(1).max(1000),
}).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return ownerRoute(request, "/api/cases/[id]/transfer-review", async owner => {
    const { id } = await params;
    const parsed = input.safeParse(await readJsonBody(request));
    if (!z.uuid().safeParse(id).success || !parsed.success) return privateJson({ error: "invalid_review" }, 400);
    const { baseVersion, txId, eventIndex, mode, note } = parsed.data;
    const view = await readCase(owner, id);
    if (!view) return privateJson({ error: "not_found" }, 404);
    const sameEvent = (row: TransferDecision) => row.txId === txId && row.eventIndex === eventIndex;
    const decisions = view.document.transferDecisions ?? [];
    const previous = decisions.find(sameEvent);
    if (view.version !== baseVersion) {
      if (previous && !isCopied(previous) && previous.version === baseVersion + 1 && previous.mode === mode && previous.note === note) return privateJson(view);
      return privateJson({ error: "conflict" }, 409);
    }
    if (view.item.closed || view.item.archived || view.document.travelRuleDemo) return privateJson({ error: "case_locked" }, 409);
    const event = buildCaseGraph(view.document).tronTransferConflicts?.find(row => row.txId === txId && row.eventIndex === eventIndex);
    if (!event) return privateJson({ error: "not_found" }, 404);
    const decision: TransferDecision = { txId, eventIndex, mode, note, version: baseVersion + 1, savedAt: new Date().toISOString() };
    const sources = { ...view.document.eventReceiptSources };
    if (mode === "verify") {
      let raw: string;
      try {
        raw = sources[txId] ?? view.document.tronReceipts?.find(r => r.txId === txId)?.raw ?? await fetchSolidReceipt(txId);
        const receipt = JSON.parse(raw);
        if (!receipt?.id || receipt.error || receipt.Error) throw new Error();
      } catch { return privateJson({ error: "receipt_unavailable" }, 503); }
      for (const row of event.observations) {
        try {
          const proof = await matchTronReceipt(raw, txId, row.from, [{ ...row, txId, eventIndex, direction: row.from === row.to ? "self" : "outgoing" }]);
          decision.match = { observation: row, block: proof.block, blockTime: JSON.parse(raw).blockTimeStamp,
            receiptHash: createHash("sha256").update(raw).digest("hex") };
          sources[txId] = raw;
          break;
        } catch { /* Try the next recorded observation against the same log. */ }
      }
      if (!decision.match) return privateJson({ error: "receipt_mismatch" }, 422);
    }
    const transferDecisions = [...decisions.filter(row => !sameEvent(row)), decision];
    if (!transferDecisions.some(row => row.txId === txId && row.match?.receiptHash)) delete sources[txId];
    const document = { ...view.document, transferDecisions, eventReceiptSources: sources };
    if (caseTooLarge(document)) return privateJson({ error: "case_size" }, 409);
    const version = await commitCase(owner, id, baseVersion, document);
    if (version <= 0) return privateJson({ error: version ? "conflict" : "not_found" }, version ? 409 : 404);
    const updated = await readCase(owner, id);
    return updated ? privateJson(updated) : privateJson({ error: "unavailable" }, 503);
  });
}
