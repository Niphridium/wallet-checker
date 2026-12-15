import "server-only";
import { z } from "zod";
import { tronFetch, USDT_CONTRACT } from "@/lib/tron/client";
import { PEER_LINK_LIMITS, type PeerHistory } from "./peer-links-core";

const page = z.object({
  success: z.literal(true).optional(), error: z.never().optional(),
  data: z.array(z.object({ type: z.string() }).passthrough()).max(PEER_LINK_LIMITS.perAddress),
});
const transfer = z.object({
    transaction_id: z.string().regex(/^[0-9a-f]{64}$/i), from: z.string(), to: z.string(),
    value: z.string().regex(/^\d{1,78}$/), block_timestamp: z.number().int().positive(),
    type: z.string().optional(), token_info: z.object({ address: z.string() }).optional(),
});

const cache = new Map<string, { until: number; history: PeerHistory }>();
const pending = new Map<string, Promise<PeerHistory>>();

async function load(address: string): Promise<PeerHistory> {
  const qs = new URLSearchParams({ limit: String(PEER_LINK_LIMITS.perAddress), contract_address: USDT_CONTRACT, only_confirmed: "true", order_by: "block_timestamp,desc" });
  const data = page.parse(await tronFetch<unknown>(`/v1/accounts/${address}/transactions/trc20?${qs}`, {
    signal: AbortSignal.timeout(6500),
  })).data;
  const events = data.filter(r => r.type === "Transfer").map(r => transfer.parse(r))
    .filter(r => (r.from === address || r.to === address)
    && (!r.token_info || r.token_info.address === USDT_CONTRACT) && BigInt(r.value) > 0).map(r => ({
    from: r.from, to: r.to, units: BigInt(r.value).toString(), txId: r.transaction_id.toLowerCase(), timestamp: r.block_timestamp,
  }));
  const history = { address, events, truncated: data.length === PEER_LINK_LIMITS.perAddress };
  cache.set(address, { until: Date.now() + 600000, history });
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return history;
}

export async function peerHistory(address: string): Promise<PeerHistory> {
  const hit = cache.get(address);
  if (hit && hit.until > Date.now()) return hit.history;
  const running = pending.get(address);
  if (running) return running;
  // Space public requests even after a failure to allow the provider to recover.
  const paced = async () => {
    if (!process.env.TRONGRID_API_KEY) await new Promise(resolve => setTimeout(resolve, 1500));
    return load(address);
  };
  const request = paced().catch(() => ({ address, events: [], truncated: false, failed: true }))
    .finally(() => pending.delete(address));
  pending.set(address, request);
  return request;
}
