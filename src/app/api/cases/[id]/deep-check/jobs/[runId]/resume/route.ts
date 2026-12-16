import { after } from "next/server";
import { z } from "zod";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { processDeepChecks } from "@/lib/cases/deep-check-worker";
import { storageClient } from "@/lib/storage/server";
import { limitReply, reserveOwner } from "@/shared/budget/budget";

export const maxDuration = 300;
type Context = { params: Promise<{ id: string; runId: string }> };

export async function POST(request: Request, { params }: Context) {
  return ownerRoute(request, "/api/cases/[id]/deep-check/jobs/[runId]/resume", async owner => {
    const { id, runId } = await params;
    if (![id, runId].every(value => z.uuid().safeParse(value).success)) return privateJson({ error: "not_found" }, 404);
    // The resumed job reads the sources again: one unit of the owner pool (C-11, C-35).
    const refused = await reserveOwner();
    if (refused) return limitReply(refused);
    const { data, error } = await storageClient().rpc("resume_wallet_deep_check", {
      p_owner: owner, p_case: id, p_source: runId,
    });
    if (error) throw error;
    if (data.error) return privateJson({ error: data.error }, data.error === "not_found" ? 404 : 409);
    after(() => processDeepChecks([data.id]));
    return privateJson({ id: data.id, version: data.version ?? null }, 202);
  });
}
