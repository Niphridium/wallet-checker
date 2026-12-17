import { z } from "zod";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { caseTooLarge, commitCase, readCase } from "@/lib/cases/server";
import { fromEvidence, readDossierCollections } from "@/lib/cases/dossier-collections";
import { isCopied, type CaseDocument, type CaseView } from "@/lib/cases/model";
import type { CollectedTransfer } from "@/lib/cases/deep-check-jobs";
import { RECEIPT_BATCH_LIMIT, type ReceiptReview, type ReceiptStatus } from "@/lib/cases/receipt-review";
import { fetchSolidReceipt } from "@/lib/tron/client";
import { matchTronReceipt } from "@/lib/tron/receipt-proof.cjs";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const base = z.object({ baseVersion: z.number().int().positive(), runId: z.uuid() });
const input = z.union([
  base.extend({ txId: hash }).strict(),
  base.extend({ operationId: z.uuid(), txIds: z.array(hash).min(1).max(RECEIPT_BATCH_LIMIT)
    .refine(ids => new Set(ids).size === ids.length) }).strict(),
]);

type Proof = NonNullable<CaseDocument["tronReceipts"]>[number];

async function selectedRows(owner: string, view: CaseView, runId: string, txIds: string[]) {
  const run = view.document.deepChecks?.find(r => r.chain === "tron" && r.id === runId);
  const stop = view.document.stoppedChecks?.find(r => r.chain === "tron" && r.id === runId);
  const address = run?.address ?? stop?.address;
  if (!address) return null;
  const rows = new Map<string, CollectedTransfer[]>();
  const invalid = new Set<string>();
  const append = (row: CollectedTransfer) => {
    const group = rows.get(row.txId) ?? [];
    group.push(row);
    rows.set(row.txId, group);
  };
  if (run) {
    for (const tx of run.evidence ?? []) {
      if (tx.asset !== "USDT" || !txIds.includes(tx.txId)) continue;
      if (tx.from.length !== 1 || tx.to.length !== 1 || (tx.amountUnits === undefined
        ? !Number.isSafeInteger(Math.round(tx.amount * 1e6)) : !/^\d{1,78}$/.test(tx.amountUnits))) invalid.add(tx.txId);
      else append(fromEvidence(tx));
    }
  } else {
    const saved = (await readDossierCollections(owner, view)).find(r => r.id === runId);
    for (const row of saved?.rows ?? []) if (txIds.includes(row.txId)) append(row);
  }
  return txIds.every(id => rows.has(id) || invalid.has(id)) ? { address, rows, invalid } : null;
}

async function replay(owner: string, id: string, baseVersion: number, runId: string, operation: string, txIds: string[]) {
  const saved = await readCase(owner, id, baseVersion + 1, false);
  const batch = saved?.document.receiptReviews?.find(r => !isCopied(r) && r.runId === runId && r.id === operation && r.version === baseVersion + 1);
  return batch && batch.results.length === txIds.length && batch.results.every((r, i) => r.txId === txIds[i])
    ? privateJson({ version: batch.version, batch }) : privateJson({ error: "conflict" }, 409);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return ownerRoute(request, "/api/cases/[id]/receipts", async owner => {
    const { id } = await params;
    const parsed = input.safeParse(await readJsonBody(request));
    if (!z.uuid().safeParse(id).success || !parsed.success) return privateJson({ error: "invalid_receipt" }, 400);
    const { baseVersion, runId } = parsed.data;
    const operation = "operationId" in parsed.data ? parsed.data.operationId : undefined;
    const txIds = "txIds" in parsed.data ? parsed.data.txIds : [parsed.data.txId];
    const view = await readCase(owner, id, undefined, false);
    if (!view) return privateJson({ error: "not_found" }, 404);
    const receipts = view.document.tronReceipts ?? [];
    if (!operation && receipts.some(r => r.runId === runId && r.txId === txIds[0])) return privateJson({ version: view.version });
    if (view.version !== baseVersion) return operation ? replay(owner, id, baseVersion, runId, operation, txIds) : privateJson({ error: "conflict" }, 409);
    if (operation && view.document.receiptReviews?.some(r => r.id === operation)) return privateJson({ error: "conflict" }, 409);
    if (view.item.closed || view.item.archived || view.document.travelRuleDemo) return privateJson({ error: "case_locked" }, 409);
    const selected = await selectedRows(owner, view, runId, txIds);
    if (!selected) return privateJson({ error: "not_found" }, 404);

    const { address, rows, invalid } = selected;
    const pending: Proof[] = [];
    const results: ReceiptReview["results"] = [];
    const deadline = operation ? AbortSignal.timeout(24_000) : undefined;
    let rateLimited = false;
    async function check(txId: string): Promise<ReceiptStatus> {
      if (receipts.some(r => r.runId === runId && r.txId === txId)) return "saved";
      if (invalid.has(txId)) return "mismatch";
      if (receipts.length + pending.length >= 40) return "limit";
      const previous = receipts.find(r => r.txId === txId);
      if (!previous && (rateLimited || deadline?.aborted)) return "deferred";
      let raw: string;
      try { raw = previous?.raw ?? await fetchSolidReceipt(txId, deadline); }
      catch (failure) {
        rateLimited ||= failure instanceof Error && failure.message.startsWith("TronGrid 429 ");
        return "unavailable";
      }
      try {
        const reply = JSON.parse(raw);
        if (!reply?.id || reply.error || reply.Error) return "unavailable";
      } catch { return "unavailable"; }
      try {
        const match = await matchTronReceipt(raw, txId, address, rows.get(txId)!);
        pending.push({ runId, txId, raw, savedAt: previous?.savedAt ?? new Date().toISOString(), ...match });
        return "matched";
      } catch { return "mismatch"; }
    }
    for (const txId of txIds) results.push({ txId, status: await check(txId) });
    if (!operation && !pending.length) {
      const status = results[0].status;
      if (status === "limit") return privateJson({ error: "receipt_limit" }, 409);
      return status === "mismatch" ? privateJson({ error: "receipt_mismatch" }, 422) : privateJson({ error: "receipt_unavailable" }, 503);
    }
    const batch = operation ? { id: operation, runId, version: baseVersion + 1, checkedAt: new Date().toISOString(), results } : undefined;
    const document = { ...view.document, ...(pending.length > 0 && { tronReceipts: [...receipts, ...pending] }),
      ...(batch && { receiptReviews: [...(view.document.receiptReviews ?? []).filter(r => r.runId !== runId), batch] }) };
    if (caseTooLarge(document)) return privateJson({ error: "case_size" }, 409);
    const version = await commitCase(owner, id, baseVersion, document);
    if (version > 0) return privateJson({ version, batch });
    if (!version) return privateJson({ error: "not_found" }, 404);
    if (operation) return replay(owner, id, baseVersion, runId, operation, txIds);
    const latest = await readCase(owner, id, undefined, false);
    return latest?.document.tronReceipts?.some(r => r.runId === runId && r.txId === txIds[0])
      ? privateJson({ version: latest.version }) : privateJson({ error: "conflict" }, 409);
  });
}
