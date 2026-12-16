import { z } from "zod";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { readCase } from "@/lib/cases/server";
import { storageClient } from "@/lib/storage/server";

const input = z.object({ action: z.enum(["close", "reopen", "archive", "restore"]), baseVersion: z.number().int().positive().max(2147483646) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return ownerRoute(request, "/api/cases/[id]/lifecycle", async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return privateJson({ error: "not_found" }, 404);
    const body = input.safeParse(await readJsonBody(request));
    if (!body.success) return privateJson({ error: "invalid_case" }, 400);
    const { data, error } = await storageClient().rpc("transition_wallet_case", {
      p_owner: owner, p_case: id, p_base: body.data.baseVersion, p_action: body.data.action,
    });
    if (error) throw error;
    if (data !== "saved") return privateJson({ error: data }, data === "not_found" ? 404 : 409);
    const view = await readCase(owner, id);
    return view ? privateJson(view) : privateJson({ error: "unavailable" }, 503);
  });
}
