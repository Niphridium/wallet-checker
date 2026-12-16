import { after } from "next/server";
import { z } from "zod";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { processDeepChecks } from "@/lib/cases/deep-check-worker";
import { storageClient } from "@/lib/storage/server";
import { rateLimit, LIMITS } from "@/lib/rate-limit";

export const maxDuration = 300;
type Context = { params: Promise<{ id: string; runId: string }> };

export async function POST(request: Request, { params }: Context) {
  return ownerRoute(request, "/api/cases/[id]/deep-check/jobs/[runId]/resume", async owner => {
    const { id, runId } = await params;
    if (![id, runId].every(value => z.uuid().safeParse(value).success)) return privateJson({ error: "not_found" }, 404);
    const limit = rateLimit(`deep-check:${owner}`, LIMITS.deepCheckPerOwner);
    if (!limit.ok) return privateJson({ error: "rate_limit" }, 429, { "Retry-After": String(limit.retryAfter) });
    const { data, error } = await storageClient().rpc("resume_wallet_deep_check", {
      p_owner: owner, p_case: id, p_source: runId,
    });
    if (error) throw error;
    if (data.error) return privateJson({ error: data.error }, data.error === "not_found" ? 404 : 409);
    after(() => processDeepChecks([data.id]));
    return privateJson({ id: data.id, version: data.version ?? null }, 202);
  });
}
