import "server-only";
import { routeAccess, type OwnerPath } from "@/app/routes.manifest";
import { requestOwner, storageConfigured } from "@/lib/storage/server";

/** JSON reply that browsers and proxies must not store. */
export function privateJson(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store", ...extra } });
}

/**
 * Entry of every route that needs a signed-in user: storage is configured, and the session passes the level that
 * src/app/routes.manifest.ts gives this path, method and action. A handler that does several things passes the action
 * it is about to do. `handler` gets the owner ID; every query inside must filter by it, because the server key skips RLS.
 */
export async function ownerRoute(request: Request, route: OwnerPath | { path: OwnerPath; action: string | undefined },
  handler: (owner: string) => Promise<Response>) {
  if (!storageConfigured()) return privateJson({ error: "unavailable" }, 503);
  const access = typeof route === "string" ? routeAccess(route, request.method) : routeAccess(route.path, request.method, route.action);
  if (!access) return privateJson({ error: "unavailable" }, 500);
  return answered(async () => {
    const owner = await requestOwner(request, access);
    return "refusal" in owner ? privateJson({ error: owner.refusal }, 401) : handler(owner.id);
  });
}

/**
 * Entry of a signed-in request that names its action in the body (review L-1 of wave S1). No byte of the body is read
 * before a declared Content-Length fits `maxBytes` and the session passes the owner level; then the body is read up to
 * `maxBytes`, so one without Content-Length stops there too. After that the action's own level applies, and a body that
 * names no known action gets the strictest level of the method. `parse` answers the input, or the reply to a bad body.
 */
export async function ownerActionRoute<T extends { action: string }>(request: Request, path: OwnerPath, maxBytes: number,
  parse: (text: string) => T | Response, handler: (owner: string, input: T) => Promise<Response>) {
  if (!storageConfigured()) return privateJson({ error: "unavailable" }, 503);
  if (declaredTooLarge(request, maxBytes)) return privateJson({ error: "too_large" }, 413);
  return answered(async () => {
    const owner = await requestOwner(request, "owner");
    if ("refusal" in owner) return privateJson({ error: owner.refusal }, 401);
    const text = await readBodyText(request, maxBytes);
    const input = text === null ? privateJson({ error: "too_large" }, 413) : parse(text);
    const access = routeAccess(path, request.method, input instanceof Response ? undefined : input.action);
    if (!access) return privateJson({ error: "unavailable" }, 500);
    if (access === "fresh") {
      const fresh = await requestOwner(request, "fresh");
      if ("refusal" in fresh) return privateJson({ error: fresh.refusal }, 401);
    }
    return input instanceof Response ? input : handler(owner.id, input);
  });
}

/** Database refusals the owner can act on become 409 with their code; anything else is 503. */
async function answered(run: () => Promise<Response>) {
  try {
    return await run();
  } catch (error) {
    const code = typeof error === "object" && error && "code" in error ? error.code : undefined;
    // WC423: the database refused to change a closed or archived case.
    if (code === "WC423") return privateJson({ error: "case_locked" }, 409);
    // WC413: case storage is full: the owner's 100 MiB, the part of cases or the 400 MB mark (20261217010000_core_budget.sql).
    if (code === "WC413") return privateJson({ error: "case_storage_limit" }, 409);
    // WC414: 20 MiB of new case versions were saved today (C-12).
    if (code === "WC414") return privateJson({ error: "case_daily_limit" }, 409);
    // WC429: 2,000 of the owner's own journal rows today, the site's rows counted apart; closing a case still works
    // (20261217020000_core_audit.sql, C-12, review N1).
    if (code === "WC429") return privateJson({ error: "audit_daily_limit" }, 429);
    // WC415: the database has reached 450 MB, past which no journal row is written (C-39).
    if (code === "WC415") return privateJson({ error: "audit_storage_limit" }, 409);
    // WC416: the part «Схемы: версии и запуски» (50 MiB) or the 400 MB mark is reached; no new run starts (20261217040000_relay_flows.sql).
    if (code === "WC416") return privateJson({ error: "flow_storage_limit" }, 409);
    return privateJson({ error: "unavailable" }, 503);
  }
}

function declaredTooLarge(request: Request, maxBytes: number) {
  const declared = request.headers.get("content-length");
  return declared !== null && !(/^\d+$/.test(declared.trim()) && Number(declared) <= maxBytes);
}

/**
 * The body as text, or null when it is longer than `maxBytes`: a declared Content-Length above the cap is refused
 * without reading, and any body is read only up to the cap.
 */
export async function readBodyText(request: Request, maxBytes: number): Promise<string | null> {
  const bytes = await readBodyBytes(request, maxBytes);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

/** The body as bytes, exactly as sent (a file whose sum is checked), or null past `maxBytes`, as readBodyText. */
export async function readBodyBytes(request: Request, maxBytes: number): Promise<Uint8Array | null> {
  if (declaredTooLarge(request, maxBytes)) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Request body as JSON; null when it is longer than `maxChars` characters (at most four bytes each are read) or is not JSON. */
export async function readJsonBody(request: Request, maxChars = 100_000): Promise<unknown> {
  const text = await readBodyText(request, maxChars * 4);
  return text === null ? null : parseJsonText(text, maxChars);
}

/** The JSON in `text`; null when it is longer than `maxChars` characters or is not JSON. */
export function parseJsonText(text: string, maxChars = 100_000): unknown {
  if (text.length > maxChars) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
