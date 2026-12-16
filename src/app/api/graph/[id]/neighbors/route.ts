import { refuseOtherSite } from "@/lib/api/cross-site";
import { validateAddress } from "@/lib/chains/address";
import { clientIp, rateLimit, LIMITS } from "@/lib/rate-limit";
import { buildReport } from "@/lib/risk/engine";
import { buildGraph, canExpandAddress, GRAPH_LIMITS } from "@/lib/risk/graph";
import { readCheckSnapshot } from "@/lib/storage/check-snapshots";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = refuseOtherSite(request);
  if (refused) return refused;
  const rl = rateLimit(`graph:${clientIp(request.headers)}`, LIMITS.graphNeighbors);
  if (!rl.ok) {
    return Response.json({ error: "rate_limit" }, { status: 429, headers: { ...headers, "Retry-After": String(rl.retryAfter) } });
  }
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (typeof body?.address !== "string" || body.address.length > 100) {
    return Response.json({ error: "invalid_address" }, { status: 400, headers });
  }
  const check = await validateAddress(body.address);
  if (!check.ok) return Response.json({ error: "invalid_address" }, { status: 400, headers });
  try {
    const snapshot = await readCheckSnapshot(id);
    if (!snapshot) return Response.json({ error: "snapshot_missing" }, { status: 404, headers });
    if (check.chain !== snapshot.report.chain || !canExpandAddress(buildGraph(snapshot.report), check.address)) {
      return Response.json({ error: "neighbor_missing" }, { status: 404, headers });
    }
    const branch = await buildReport(check.address);
    if (branch.facts.historyStatus === "error") {
      return Response.json({ error: "history_unavailable" }, { status: 502, headers });
    }
    return Response.json({
      graph: buildGraph(branch),
      truncated: branch.facts.windowTruncated || (branch.chain === "bitcoin" && branch.counterparties.length > GRAPH_LIMITS.counterparties),
    }, { headers });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers });
  }
}
