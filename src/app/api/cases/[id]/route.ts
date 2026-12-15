import { createHash } from "node:crypto";
import { caseJsonKey } from "@/lib/cases/json-key";
import { z } from "zod";
import { caseBody, caseRequest, caseResponse, commitCase, readCase, readVersionBalances, updateCaseInput, updateDocument } from "@/lib/cases/server";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return caseResponse({ error: "not_found" }, 404);
    const raw = new URL(request.url).searchParams.get("version");
    const version = raw === null ? undefined : Number(raw);
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 1 || version > 2_147_483_647)) {
      return caseResponse({ error: "invalid_case" }, 400);
    }
    const balancesOnly = new URL(request.url).searchParams.get("include") === "balances";
    if (balancesOnly && !version) return caseResponse({ error: "invalid_case" }, 400);
    const view = await readCase(owner, id, version, !balancesOnly);
    if (balancesOnly && view) return caseResponse(await readVersionBalances(owner, view.document), 200, { "Cache-Control": "private, no-store" });
    return view ? caseResponse(view) : caseResponse({ error: "not_found" }, 404);
  });
}

export async function PUT(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return caseResponse({ error: "not_found" }, 404);
    const input = updateCaseInput.safeParse(await caseBody(request));
    if (!input.success) return caseResponse({ error: "invalid_case" }, 400);
    const old = await readCase(owner, id, undefined, false);
    if (!old) return caseResponse({ error: "not_found" }, 404);
    const { baseVersion, attemptId } = input.data;
    const target = baseVersion + 1;
    const digest = attemptId ? createHash("sha256").update(caseJsonKey(input.data)).digest("hex") : undefined;
    async function resolveConcurrent(currentVersion: number) {
      if (attemptId && currentVersion >= target) {
        const saved = await readCase(owner, id, target);
        const receipt = saved?.document.editReceipt;
        if (saved && receipt?.version === target && receipt.attemptId === attemptId && receipt.digest === digest) {
          const current = saved.item.current_version === target ? saved : await readCase(owner, id);
          if (!current) return caseResponse({ error: "not_found" }, 404);
          return caseResponse({ ...current, confirmedVersion: target });
        }
      }
      return caseResponse({ error: "conflict", version: currentVersion }, 409);
    }
    if (old.version !== baseVersion) return resolveConcurrent(old.version);
    if (old.item.closed || old.item.archived) return caseResponse({ error: "case_locked" }, 409);
    const result = await updateDocument(owner, old.document, input.data);
    if (!("document" in result) || !result.document) return caseResponse({ error: result.error }, result.status);
    if (attemptId && digest) result.document.editReceipt = { attemptId, digest, version: target };
    else delete result.document.editReceipt;
    const version = await commitCase(owner, id, old.version, result.document);
    if (version < 0) return resolveConcurrent(-version);
    if (!version) return caseResponse({ error: "not_found" }, 404);
    const saved = await readCase(owner, id, version);
    return saved ? caseResponse(saved) : caseResponse({ error: "unavailable" }, 503);
  });
}
