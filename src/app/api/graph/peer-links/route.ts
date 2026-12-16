import { z } from "zod";
import { refuseOtherSite } from "@/lib/api/cross-site";
import { TRON_ADDRESS_RE, validateTronAddress } from "@/lib/chains/tron";
import { readJsonBody } from "@/lib/api/owner-route";
import { peerHistory } from "@/lib/risk/peer-links";
import { PEER_LINK_LIMITS } from "@/lib/risk/peer-links-core";
import { limitReply, reserveGuest } from "@/shared/budget/budget";

export const maxDuration = 60;

const Body = z.object({
  addresses: z.array(z.string().regex(TRON_ADDRESS_RE)).min(1).max(PEER_LINK_LIMITS.batch),
  members: z.array(z.string().regex(TRON_ADDRESS_RE)).max(PEER_LINK_LIMITS.members).optional(),
});

/** Scans share the TronGrid queue with the address checks; two at a time on one instance leave room for them. */
const MAX_SCANS = 2;
let scans = 0;

export async function POST(request: Request) {
  const refused = refuseOtherSite(request);
  if (refused) return refused;
  const parsed = Body.safeParse(await readJsonBody(request));
  if (!parsed.success) return Response.json({ error: "invalid" }, { status: 400 });
  const addresses = [...new Set(parsed.data.addresses)];
  if ((await Promise.all(addresses.map(validateTronAddress))).some(r => !r.ok)) return Response.json({ error: "invalid" }, { status: 400 });
  const members = parsed.data.members && new Set(parsed.data.members);
  if (scans >= MAX_SCANS) return Response.json({ error: "busy" }, { status: 429, headers: { "Retry-After": "10" } });
  scans++;
  try {
    // One unit of the guest pool per batch of up to 12 addresses, before the source is asked (C-11).
    const limited = await reserveGuest(request.headers);
    if (limited) return limitReply(limited);
    return await scan(request, addresses, members);
  } finally {
    scans--;
  }
}

async function scan(request: Request, addresses: string[], members?: Set<string>) {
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
