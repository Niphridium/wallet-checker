import { NextResponse } from "next/server";
import { refuseOtherSite } from "@/lib/api/cross-site";
import { clientIp, rateLimit, LIMITS } from "@/lib/rate-limit";
import { normalizeTransactionHash } from "@/lib/transactions/model";
import { analyzeTransaction } from "@/lib/transactions/server";
import { issueTransactionSaveKey } from "@/lib/transactions/snapshots";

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
  const limit = rateLimit(`transaction-analysis:${clientIp(request.headers)}`, LIMITS.transactionAnalysis);
  if (!limit.ok) {
    return NextResponse.json({ error: "rate_limit" }, { headers: { ...headers, "Retry-After": String(limit.retryAfter) }, status: 429 });
  }
  try {
    const result = await analyzeTransaction(chain, txId);
    return result ? NextResponse.json({ ...result, saveKey: issueTransactionSaveKey(result) }, { headers })
      : NextResponse.json({ error: "not_found" }, { headers, status: 404 });
  } catch {
    return NextResponse.json({ error: "provider_unavailable" }, { headers, status: 503 });
  }
}
