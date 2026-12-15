import { after } from "next/server";
import { z } from "zod";
import { caseRequest, caseResponse } from "@/lib/cases/server";
import { processDeepChecks } from "@/lib/cases/deep-check-worker";
import { storageClient } from "@/lib/storage/server";
import { rateLimit } from "@/lib/rate-limit";

export const maxDuration = 300;
type Context = { params: Promise<{ id: string; runId: string }> };

export async function POST(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const { id, runId } = await params;
    if (![id, runId].every(value => z.uuid().safeParse(value).success)) return caseResponse({ error: "not_found" }, 404);
    const limit = rateLimit(`deep-check:${owner}`, 4);
    if (!limit.ok) return caseResponse({ error: "rate_limit" }, 429, { "Retry-After": String(limit.retryAfter) });
    const { data, error } = await storageClient().rpc("resume_wallet_deep_check", {
      p_owner: owner, p_case: id, p_source: runId,
    });
    if (error) throw error;
    if (data.error) return caseResponse({ error: data.error }, data.error === "not_found" ? 404 : 409);
    after(() => processDeepChecks([data.id]));
    return caseResponse({ id: data.id, version: data.version ?? null }, 202);
  });
}
