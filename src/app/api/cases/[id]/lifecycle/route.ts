import { z } from "zod";
import { caseBody, caseRequest, caseResponse, readCase } from "@/lib/cases/server";
import { storageClient } from "@/lib/storage/server";

const input = z.object({ action: z.enum(["close", "reopen", "archive", "restore"]), baseVersion: z.number().int().positive().max(2147483646) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return caseRequest(request, async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return caseResponse({ error: "not_found" }, 404);
    const body = input.safeParse(await caseBody(request));
    if (!body.success) return caseResponse({ error: "invalid_case" }, 400);
    const { data, error } = await storageClient().rpc("transition_wallet_case", {
      p_owner: owner, p_case: id, p_base: body.data.baseVersion, p_action: body.data.action,
    });
    if (error) throw error;
    if (data !== "saved") return caseResponse({ error: data }, data === "not_found" ? 404 : 409);
    const view = await readCase(owner, id);
    return view ? caseResponse(view) : caseResponse({ error: "unavailable" }, 503);
  });
}
