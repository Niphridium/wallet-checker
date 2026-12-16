import { NextResponse } from "next/server";
import { refuseOtherSite } from "@/lib/api/cross-site";
import { normalizeTransactionHash } from "@/lib/transactions/model";
import { analyzeTransaction } from "@/lib/transactions/server";
import { issueTransactionSaveKey } from "@/lib/transactions/snapshots";
import { limitReply, reserveGuest } from "@/shared/budget/budget";

export const maxDuration = 30;

export async function GET(request: Request) {
  const refused = refuseOtherSite(request);
  if (refused) return refused;
  const query = new URL(request.url).searchParams;
  const chain = query.get("chain");
  const txId = normalizeTransactionHash(query.get("tx") ?? "");
  const headers = { "Cache-Control": "no-store" };
  if (!txId || (chain !== "tron" && chain !== "bitcoin")) {
    return NextResponse.json({ error: "invalid_query" }, { headers, status: 400 });
  }
  // One unit of the guest pool before the source is asked (C-11).
  const limited = await reserveGuest(request.headers);
  if (limited) return limitReply(limited);
  try {
    const result = await analyzeTransaction(chain, txId);
    return result ? NextResponse.json({ ...result, saveKey: issueTransactionSaveKey(result) }, { headers })
      : NextResponse.json({ error: "not_found" }, { headers, status: 404 });
  } catch {
    return NextResponse.json({ error: "provider_unavailable" }, { headers, status: 503 });
  }
}
