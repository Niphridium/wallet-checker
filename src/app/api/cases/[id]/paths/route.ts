import { z } from "zod";
import { CASE_LIMITS } from "@/lib/cases/model";
import { casePathChain, casePathCriteriaKey, casePathKey, findCasePaths, parseCasePathCriteria } from "@/lib/cases/paths";
import { graphRouteInput } from "@/lib/cases/graph-route-input";
import { matchesGraphRoute, resolveGraphRoute } from "@/lib/cases/graph-route";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { caseTooLarge, commitCase, readCase } from "@/lib/cases/server";

const searchInput = z.object({
  baseVersion: z.number().int().min(1).max(2_147_483_646),
  key: z.string().min(1).max(1024),
  from: z.string().min(1).max(100),
  to: z.string().min(1).max(100),
  criteria: z.object({
    asset: z.enum(["USDT", "BTC"]),
    from: z.string().max(10),
    through: z.string().max(10),
    minimum: z.string().max(40),
  }).optional(),
});
const input = z.union([searchInput, z.object({
  baseVersion: searchInput.shape.baseVersion,
  graphRoute: graphRouteInput,
})]);
type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  return ownerRoute(request, "/api/cases/[id]/paths", async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return privateJson({ error: "not_found" }, 404);
    const parsed = input.safeParse(await readJsonBody(request));
    if (!parsed.success) return privateJson({ error: "invalid_case" }, 400);
    const { baseVersion } = parsed.data;
    const view = await readCase(owner, id);
    if (!view) return privateJson({ error: "not_found" }, 404);
    const saved = view.document.paths ?? [];
    let path;
    if ("graphRoute" in parsed.data) {
      const { graphRoute } = parsed.data;
      if (saved.some(item => matchesGraphRoute(item, graphRoute))) return privateJson(view);
      if (view.version !== baseVersion) return privateJson({ error: "conflict", version: view.version }, 409);
      path = resolveGraphRoute(view.document, graphRoute);
    } else {
      const { key, from, to, criteria } = parsed.data;
      const existing = saved.find(path => casePathKey(path) === key
        && path.hops[0]?.from === from && path.hops.at(-1)?.to === to);
      if (criteria) {
        const chain = existing?.chain ?? casePathChain(view.document, from, to);
        if (!chain) return privateJson({ error: "path_missing" }, 404);
        const selection = parseCasePathCriteria(chain, criteria);
        if ("error" in selection) return privateJson({ error: "invalid_path_criteria" }, 400);
        if (existing && casePathCriteriaKey(existing.criteria) === casePathCriteriaKey(selection.criteria)) return privateJson(view);
      } else if (existing && !existing.criteria) return privateJson(view);
      if (view.version !== baseVersion) return privateJson({ error: "conflict", version: view.version }, 409);
      path = findCasePaths(view.document, from, to, criteria).find(path => casePathKey(path) === key);
    }
    if (!path) return privateJson({ error: "path_missing" }, 404);
    if (saved.length >= CASE_LIMITS.paths) return privateJson({ error: "path_limit" }, 409);
    const document = { ...view.document, paths: [...saved, { ...path, id: crypto.randomUUID(), savedAt: new Date().toISOString() }] };
    if (caseTooLarge(document)) return privateJson({ error: "case_size" }, 409);
    const version = await commitCase(owner, id, view.version, document);
    if (version < 0) return privateJson({ error: "conflict", version: -version }, 409);
    if (!version) return privateJson({ error: "not_found" }, 404);
    const updated = await readCase(owner, id);
    return updated ? privateJson(updated) : privateJson({ error: "unavailable" }, 503);
  });
}
