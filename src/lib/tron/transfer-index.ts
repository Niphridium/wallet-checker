import "server-only";
import { validateTronAddress } from "@/lib/chains/tron";
import { storageClient, storageConfigured } from "@/lib/storage/server";
import { getUsdtTransfers, type UsdtTransfer } from "./client";

const WINDOW_MS = 90 * 86_400_000;
const MAX_EVENTS = 2_000;
const MAX_ADDRESSES = 5;

function configuredAddresses() {
  return [...new Set((process.env.TRON_INDEX_ADDRESSES ?? "").split(/[\s,]+/).filter(Boolean))];
}

export type IndexedTronHistory = {
  transfers: UsdtTransfer[];
  windowStart: number;
  windowEnd: number;
  updatedAt: string;
};

export async function readTronTransferIndex(address: string): Promise<IndexedTronHistory | undefined> {
  if (!configuredAddresses().includes(address) || !storageConfigured()) return;
  const { data, error } = await storageClient().from("wallet_tron_transfer_index")
    .select("window_start_ms,window_end_ms,updated_at,transfers").eq("address", address).maybeSingle();
  if (error || !data) return;
  return {
    transfers: data.transfers, windowStart: data.window_start_ms, windowEnd: data.window_end_ms, updatedAt: data.updated_at,
  };
}

async function refreshAddress(address: string, now: number) {
  const from = now - WINDOW_MS;
  const { transfers, truncated, conflicts } = await getUsdtTransfers(address, MAX_EVENTS, {
    from, to: now, signal: AbortSignal.timeout(40_000),
  });
  if (truncated || conflicts?.length) return "incomplete";
  const { data, error } = await storageClient().rpc("publish_tron_transfer_index", {
    p_address: address, p_window_start_ms: from, p_window_end_ms: now, p_transfers: transfers,
  });
  if (error || typeof data !== "boolean") throw new Error("Could not publish TRON transfer index");
  return data ? "updated" : "unchanged";
}

export async function refreshTronTransferIndex(now = Date.now()) {
  const addresses = configuredAddresses();
  if (!addresses.length) return { updated: 0, unchanged: 0, incomplete: 0, failed: 0 };
  if (!storageConfigured() || addresses.length > MAX_ADDRESSES) throw new Error("Invalid TRON index configuration");
  const checks = await Promise.all(addresses.map(validateTronAddress));
  if (checks.some(check => !check.ok)) throw new Error("Invalid TRON index address");
  const result = { updated: 0, unchanged: 0, incomplete: 0, failed: 0 };
  for (const address of addresses) {
    try {
      result[await refreshAddress(address, now)]++;
    } catch {
      result.failed++;
    }
  }
  return result;
}
