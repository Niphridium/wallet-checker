import { refuseOtherSite } from "@/lib/api/cross-site";
import { validateAddress } from "@/lib/chains/address";
import { readJsonBody } from "@/lib/api/owner-route";
import { buildReport } from "@/lib/risk/engine";
import { buildGraph, canExpandAddress, GRAPH_LIMITS } from "@/lib/risk/graph";
import { readCheckSnapshot } from "@/lib/storage/check-snapshots";
import { limitReply, reserveGuest } from "@/shared/budget/budget";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = refuseOtherSite(request);
  if (refused) return refused;
  const { id } = await params;
  const body = await readJsonBody(request, 1_000) as { address?: unknown } | null;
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
    // One unit of the guest pool before the sources run (C-11).
    const limited = await reserveGuest(request.headers);
    if (limited) return limitReply(limited);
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
