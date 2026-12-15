import type { Chain } from "@/lib/risk/types";

export type HistoryPeriod = { from: string; to: string };

export type DeepCheckJobState = "queued" | "collect" | "analyze" | "save" | "saved" | "failed" | "stopped";
export type DeepCheckJob = {
  id: string; address: string; chain: Chain; state: DeepCheckJobState;
  history_period?: HistoryPeriod | null; resume_of?: string | null; checkpoint_count?: number; version: number | null; partial: boolean | null; error_code: string | null; created_at: string; updated_at: string;
};
export type CollectedTransfer = {
  txId: string; timestamp?: number; direction: "incoming" | "outgoing" | "self";
  amountUnits: string; eventIndex?: number; from?: string; to?: string;
};
export type TronHistoryCursor = { chain: "tron"; pageDigests: string[]; hasNext: boolean };
export type BitcoinHistoryCursor = { chain: "bitcoin"; pages: number; done: boolean; transactions: import("../bitcoin/client").BitcoinTransaction[] };
export type HistoryCursor = TronHistoryCursor | BitcoinHistoryCursor;
export type HistoryScope = { cutoff: number; from?: number; resumed?: boolean; cursor?: HistoryCursor };
export type CollectionCheckpoint = (step: number, rows: CollectedTransfer[], cursor: HistoryCursor) => Promise<void>;
export type StoppedCheck = { id: string; address: string; chain: Chain; count: number; stoppedAt: string; historyPeriod?: HistoryPeriod };
export type DeepCheckRun = { runId: string; address: string; period?: HistoryPeriod };

export function collectionAmount(units: string, chain: Chain) {
  const precision = chain === "bitcoin" ? 8 : 6;
  const digits = units.padStart(precision + 1, "0");
  const fraction = digits.slice(-precision).replace(/0+$/, "");
  return digits.slice(0, -precision) + (fraction ? "." + fraction : "");
}

export function activeDeepCheck(job: DeepCheckJob) {
  return job.state !== "saved" && job.state !== "failed" && job.state !== "stopped";
}

export async function requestDeepChecks(endpoint: string, token: string, runs?: DeepCheckRun[], signal?: AbortSignal) {
  const reply = await fetch(endpoint, {
    method: runs ? "POST" : "GET", cache: "no-store", signal,
    headers: { Authorization: `Bearer ${token}`, ...(runs && { "Content-Type": "application/json" }) },
    body: runs && JSON.stringify({ runs }),
  });
  const data = await reply.json();
  if (!reply.ok) throw new Error(data.error ?? "unavailable");
  return data.jobs as DeepCheckJob[];
}
