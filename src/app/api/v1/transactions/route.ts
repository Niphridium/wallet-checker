import { z } from "zod";
import { caseBody, caseResponse } from "@/lib/cases/server";
import { validateAddress } from "@/lib/chains/address";
import { integrationKeyHash, integrationUnauthorized } from "@/lib/integrations/key-access";
import { integrationTransaction } from "@/lib/integrations/transaction-access";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { storageClient, storageConfigured } from "@/lib/storage/server";
import { normalizeTransactionHash, type TransactionAnalysis, type TransactionSnapshot } from "@/lib/transactions/model";
import { analyzeTransaction } from "@/lib/transactions/server";
import { indexFields, matchesTransfer, transactionTransfers, transactionTransferSelector, type TransferSelector } from "@/lib/transactions/transfer-selection";

export const maxDuration = 30;

const input = z.object({
  chain: z.enum(["tron", "bitcoin"]),
  txId: z.string().max(80),
  recipient: z.string().min(1).max(100),
  asset: z.enum(["TRX", "USDT", "BTC"]),
  units: z.string().regex(/^(0|[1-9][0-9]{0,77})$/).optional(),
  selector: z.object({ field: z.enum(indexFields), index: z.number().int().min(0).max(2_147_483_647) }).strict().optional(),
}).strict();
type CheckInput = z.infer<typeof input>;
type CheckState =
  | { status: "claimed"; lease: string }
  | { status: "saved"; snapshot: TransactionSnapshot }
  | { status: "running" | "retry" | "rate_limit"; retryAfter: number }
  | { status: "unauthorized" | "forbidden" | "not_found" | "idempotency_conflict" | "storage_limit" };

export async function POST(request: Request) {
  const hash = integrationKeyHash(request);
  if (!hash) return integrationUnauthorized();
  const limit = rateLimit(`integration-check:${clientIp(request.headers)}`, 30);
  if (!limit.ok) return caseResponse({ error: "rate_limit" }, 429, { "Retry-After": String(limit.retryAfter) });
  const parsed = input.safeParse(await caseBody(request));
  const requestId = z.uuid().safeParse(request.headers.get("idempotency-key")?.trim().toLowerCase()).data;
  if (!requestId || !parsed.success) return caseResponse({ error: "invalid_check" }, 400);
  const value = parsed.data;
  const isBTC = value.chain === "bitcoin";
  const txId = normalizeTransactionHash(value.txId);
  if (!txId || isBTC !== (value.asset === "BTC") || (value.selector && isBTC !== (value.selector.field === "outputIndex"))) {
    return caseResponse({ error: "invalid_check" }, 400);
  }
  const recipient = await validateAddress(value.recipient);
  if (!recipient.ok || recipient.chain !== value.chain) return caseResponse({ error: "invalid_recipient" }, 400);
  if (!storageConfigured()) return caseResponse({ error: "unavailable" }, 503);
  const payload = { ...value, txId, recipient: recipient.address };
  try {
    const db = storageClient();
    const args = { p_hash: hash, p_request: requestId };
    const { data, error } = await db.rpc("claim_wallet_transaction_api_check", { ...args, p_input: payload });
    if (error) throw error;
    const claim: CheckState = data;
    if (claim.status !== "claimed") return checkResponse(claim, payload, false);

    let result: TransactionAnalysis | null = null;
    let outcome: "saved" | "not_found" | "retry";
    try {
      result = await analyzeTransaction(value.chain, txId);
      outcome = result ? "saved" : "not_found";
    } catch { outcome = "retry"; }
    const finished = await db.rpc("finish_wallet_transaction_api_check", {
      ...args, p_lease: claim.lease, p_outcome: outcome, p_result: result,
    });
    if (finished.error) throw finished.error;
    return checkResponse(finished.data, payload, true);
  } catch {
    return caseResponse({ error: "unavailable" }, 503, { "Retry-After": "5" });
  }
}

function checkResponse(state: CheckState, input: CheckInput, created: boolean) {
  switch (state.status) {
    case "unauthorized": return integrationUnauthorized();
    case "forbidden": return caseResponse({ error: "insufficient_scope" }, 403);
    case "not_found": return caseResponse({ error: "transaction_not_found" }, 404);
    case "idempotency_conflict": return caseResponse({ error: state.status }, 409);
    case "storage_limit": return caseResponse({ error: state.status }, 409);
    case "running": return caseResponse({ status: "processing" }, 202, { "Retry-After": String(state.retryAfter) });
    case "retry": return caseResponse({ error: "provider_unavailable" }, 503, { "Retry-After": String(state.retryAfter) });
    case "rate_limit": return caseResponse({ error: state.status }, 429, { "Retry-After": String(state.retryAfter) });
    case "saved": return checkedTransfer(state.snapshot, input, created);
    default: return caseResponse({ error: "unavailable" }, 503);
  }
}

function checkedTransfer(snapshot: TransactionSnapshot, input: CheckInput, created: boolean) {
  const { transaction } = snapshot.result;
  const identified = { snapshotId: snapshot.id, status: transaction.status };
  if (transaction.status !== "confirmed") {
    return caseResponse({ ...identified, transfer: null }, created ? 201 : 200);
  }
  const candidates = transactionTransfers(transaction).filter(transfer => transfer.asset === input.asset
    && transfer.to === input.recipient && (input.units === undefined || transfer.units === input.units)
    && (!input.selector || matchesTransfer(transfer, input.selector)));
  if (candidates.length === 0) return caseResponse({ ...identified, error: "transfer_not_found" }, 404);
  if (candidates.length > 1) {
    const selectors: TransferSelector[] = candidates.map(transactionTransferSelector);
    return caseResponse({ ...identified, error: "ambiguous_transfer", selectors }, 409);
  }
  return caseResponse(integrationTransaction(snapshot, transactionTransferSelector(candidates[0]), candidates[0]), created ? 201 : 200);
}
