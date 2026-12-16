import "server-only";
import { createHmac, hkdfSync, randomUUID, timingSafeEqual } from "node:crypto";
import { storageClient, storageConfigured } from "@/lib/storage/server";
import type { TransactionAnalysis, TransactionSaveKey, TransactionSnapshot } from "./model";

const lifetime = 30 * 60_000;

/**
 * The key that signs save keys, derived from the database key with a fixed label (S1-8): the database key itself
 * never signs anything a browser holds, and this key opens nothing in the database.
 */
export function saveKeySecret(databaseKey: string) {
  return Buffer.from(hkdfSync("sha256", databaseKey, "", "wallet-transaction-analysis/save-key/v1", 32));
}

function sign(id: string, observedAt: string, result: unknown) {
  return createHmac("sha256", saveKeySecret(process.env.SUPABASE_SECRET_KEY!))
    .update(JSON.stringify(["wallet-transaction-analysis/v1", id, observedAt, result])).digest();
}

export function issueTransactionSaveKey(result: TransactionAnalysis): TransactionSaveKey | undefined {
  if (!storageConfigured()) return undefined;
  const id = randomUUID();
  const observedAt = new Date().toISOString();
  return { id, observedAt, signature: sign(id, observedAt, result).toString("hex") };
}

export function verifyTransactionSaveKey({ id, observedAt, signature }: TransactionSaveKey, result: unknown): result is TransactionAnalysis {
  if (!storageConfigured() || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const age = Date.now() - Date.parse(observedAt);
  return age >= -60_000 && age <= lifetime && timingSafeEqual(sign(id, observedAt, result), Buffer.from(signature, "hex"));
}

export async function saveTransactionSnapshot(owner: string, snapshot: TransactionSnapshot) {
  const { data, error } = await storageClient().rpc("save_wallet_transaction_analysis", {
    p_owner: owner, p_id: snapshot.id, p_observed_at: snapshot.observedAt, p_result: snapshot.result,
  });
  if (error || typeof data !== "boolean") throw new Error("Could not save the transaction snapshot");
  return data;
}

export async function readTransactionSnapshot(owner: string, id: string): Promise<TransactionSnapshot | null> {
  const { data, error } = await storageClient().from("wallet_transaction_analyses")
    .select("id,observed_at,result").eq("owner_id", owner).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? { id: data.id, observedAt: data.observed_at, result: data.result } : null;
}
