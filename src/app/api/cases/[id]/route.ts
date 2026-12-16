import { createHash } from "node:crypto";
import { caseJsonKey } from "@/lib/cases/json-key";
import { z } from "zod";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { commitCase, readCase, readVersionBalances, updateCaseInput, updateDocument } from "@/lib/cases/server";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  return ownerRoute(request, "/api/cases/[id]", async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return privateJson({ error: "not_found" }, 404);
    const raw = new URL(request.url).searchParams.get("version");
    const version = raw === null ? undefined : Number(raw);
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 1 || version > 2_147_483_647)) {
      return privateJson({ error: "invalid_case" }, 400);
    }
    const balancesOnly = new URL(request.url).searchParams.get("include") === "balances";
    if (balancesOnly && !version) return privateJson({ error: "invalid_case" }, 400);
    const view = await readCase(owner, id, version, !balancesOnly);
    if (balancesOnly && view) return privateJson(await readVersionBalances(owner, view.document), 200, { "Cache-Control": "private, no-store" });
    return view ? privateJson(view) : privateJson({ error: "not_found" }, 404);
  });
}

export async function PUT(request: Request, { params }: Context) {
  return ownerRoute(request, "/api/cases/[id]", async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return privateJson({ error: "not_found" }, 404);
    const input = updateCaseInput.safeParse(await readJsonBody(request));
    if (!input.success) return privateJson({ error: "invalid_case" }, 400);
    const old = await readCase(owner, id, undefined, false);
    if (!old) return privateJson({ error: "not_found" }, 404);
    const { baseVersion, attemptId } = input.data;
    const target = baseVersion + 1;
    const digest = attemptId ? createHash("sha256").update(caseJsonKey(input.data)).digest("hex") : undefined;
    async function resolveConcurrent(currentVersion: number) {
      if (attemptId && currentVersion >= target) {
        const saved = await readCase(owner, id, target);
        const receipt = saved?.document.editReceipt;
        if (saved && receipt?.version === target && receipt.attemptId === attemptId && receipt.digest === digest) {
          const current = saved.item.current_version === target ? saved : await readCase(owner, id);
          if (!current) return privateJson({ error: "not_found" }, 404);
          return privateJson({ ...current, confirmedVersion: target });
        }
      }
      return privateJson({ error: "conflict", version: currentVersion }, 409);
    }
    if (old.version !== baseVersion) return resolveConcurrent(old.version);
    if (old.item.closed || old.item.archived) return privateJson({ error: "case_locked" }, 409);
    const result = await updateDocument(owner, old.document, input.data);
    if (!("document" in result) || !result.document) return privateJson({ error: result.error }, result.status);
    if (attemptId && digest) result.document.editReceipt = { attemptId, digest, version: target };
    else delete result.document.editReceipt;
    const version = await commitCase(owner, id, old.version, result.document);
    if (version < 0) return resolveConcurrent(-version);
    if (!version) return privateJson({ error: "not_found" }, 404);
    const saved = await readCase(owner, id, version);
    return saved ? privateJson(saved) : privateJson({ error: "unavailable" }, 503);
  });
}
