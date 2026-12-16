import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { personalMatches } from "@/lib/lists/server";
import { clientIp, LIMITS, rateLimit } from "@/lib/rate-limit";
import { resolveSubmittedReport } from "@/lib/storage/check-snapshots";

/** POST { checkId } → matches of the signed-in person's own lists for that stored check. */
export async function POST(request: Request) {
  if (!rateLimit(`matches:${clientIp(request.headers)}`, LIMITS.personalMatches).ok) return privateJson({ error: "rate_limit" }, 429);
  return ownerRoute(request, "/api/personal-matches", async owner => {
    const body = await readJsonBody(request);
    const report = await resolveSubmittedReport((body as { checkId?: unknown } | null)?.checkId);
    if (!report) return privateJson({ error: "snapshot_unavailable" }, 404);
    return privateJson({ matches: await personalMatches(owner, report) });
  });
}
