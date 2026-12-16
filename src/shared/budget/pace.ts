import "server-only";
import { storageClient, storageConfigured } from "@/lib/storage/server";

/**
 * The queue of requests to a source, shared by every instance of the site (C-11; the 'tron' row of core_budget).
 * The contract, which tests/risk-engine.cjs also plays in memory:
 * - `sourceSlot` takes the next start: not before now, the previous start plus its gap, or the end of a hold. It
 *   answers the milliseconds to wait, or null, writing nothing, when that wait would exceed `maxWaitMs`.
 * - `sourceHold(ms)` records that the source suspended us: nothing starts for `ms`, at most five minutes. With 0 it
 *   only reads. It answers how long the hold still lasts.
 * Local development without a database has no queue. The site itself never runs without one.
 */
export type Source = "tron";

function local(): 0 {
  if (process.env.NODE_ENV === "production") throw new Error("Source pacing unavailable");
  return 0;
}

export async function sourceSlot(source: Source, gapMs: number, maxWaitMs: number): Promise<number | null> {
  if (!storageConfigured()) return local();
  const { data, error } = await storageClient().rpc("core_source_slot", {
    p_source: source, p_gap_ms: Math.round(gapMs), p_max_wait_ms: Math.max(0, Math.floor(maxWaitMs)),
  });
  if (error || (data !== null && typeof data !== "number")) throw new Error("Source pacing unavailable");
  return data;
}

export async function sourceHold(source: Source, ms: number): Promise<number> {
  if (!storageConfigured()) return local();
  const { data, error } = await storageClient().rpc("core_source_hold", { p_source: source, p_ms: Math.max(0, Math.ceil(ms)) });
  if (error || typeof data !== "number") throw new Error("Source pacing unavailable");
  return data;
}
