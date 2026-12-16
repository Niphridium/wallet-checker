import "server-only";
import { routeAccess, type OwnerPath } from "@/app/routes.manifest";
import { clientIp, LIMITS, rateLimit } from "@/lib/rate-limit";
import { requestOwner, storageConfigured } from "@/lib/storage/server";

/** JSON reply that browsers and proxies must not store. */
export function privateJson(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store", ...extra } });
}

/**
 * Entry of every route that needs a signed-in user: storage is configured, at most LIMITS.workspace requests a minute from one IP,
 * and the session passes the level that src/app/routes.manifest.ts gives this path, method and action. A handler that does
 * several things passes the action it is about to do. `handler` gets the owner ID; every query inside must filter by it,
 * because the server key skips RLS.
 */
export async function ownerRoute(request: Request, route: OwnerPath | { path: OwnerPath; action: string | undefined },
  handler: (owner: string) => Promise<Response>) {
  if (!storageConfigured()) return privateJson({ error: "unavailable" }, 503);
  const limit = rateLimit(`cases:${clientIp(request.headers)}`, LIMITS.workspace);
  if (!limit.ok) return privateJson({ error: "rate_limit" }, 429, { "Retry-After": String(limit.retryAfter) });
  const access = typeof route === "string" ? routeAccess(route, request.method) : routeAccess(route.path, request.method, route.action);
  if (!access) return privateJson({ error: "unavailable" }, 500);
  try {
    const owner = await requestOwner(request, access);
    return "refusal" in owner ? privateJson({ error: owner.refusal }, 401) : await handler(owner.id);
  } catch (error) {
    const code = typeof error === "object" && error && "code" in error ? error.code : undefined;
    // WC423: the database refused to change a closed or archived case.
    if (code === "WC423") return privateJson({ error: "case_locked" }, 409);
    // WC413: the owner's case versions and packages reached their storage budget (20261216120100_case_storage_budget.sql).
    if (code === "WC413") return privateJson({ error: "case_storage_limit" }, 409);
    return privateJson({ error: "unavailable" }, 503);
  }
}

/** Request body as JSON; null when it is longer than 100,000 characters or is not JSON. */
export async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > 100_000) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
