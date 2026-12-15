import { z } from "zod";
import { TRON_ADDRESS_RE, validateTronAddress } from "@/lib/chains/tron";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { peerHistory } from "@/lib/risk/peer-links";
import { PEER_LINK_LIMITS } from "@/lib/risk/peer-links-core";

export const maxDuration = 60;

const Body = z.object({
  addresses: z.array(z.string().regex(TRON_ADDRESS_RE)).min(1).max(PEER_LINK_LIMITS.batch),
  members: z.array(z.string().regex(TRON_ADDRESS_RE)).max(PEER_LINK_LIMITS.members).optional(),
});

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid" }, { status: 400 });
  const limit = rateLimit(`peer-links:${clientIp(request.headers)}`, 30);
  if (!limit.ok) return Response.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(limit.retryAfter) } });
  const addresses = [...new Set(parsed.data.addresses)];
  if ((await Promise.all(addresses.map(validateTronAddress))).some(r => !r.ok)) return Response.json({ error: "invalid" }, { status: 400 });
  const members = parsed.data.members && new Set(parsed.data.members);
  // Unkeyed public TronGrid traffic is burst-limited. Keep each request bounded
  // even if the provider stalls, with time left for Vercel to return coverage.
  const histories = [];
  const deadline = Date.now() + 48000;
  for (const address of addresses) {
    if (Date.now() + 6500 >= deadline || request.signal.aborted) {
      histories.push({ address, failed: true, truncated: false, events: [] });
      continue;
    }
    histories.push(await peerHistory(address));
  }
  return Response.json({ histories: histories.map(history => members ? {
    ...history, events: history.events.filter(e => members.has(e.from) && members.has(e.to)),
  } : history) }, { headers: { "Cache-Control": "private, no-store" } });
}
