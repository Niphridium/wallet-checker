import { deepCheckRunInput, checkInputError } from "@/lib/cases/check-request";
import { after } from "next/server";
import { z } from "zod";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { deepCheckJobFields, processDeepChecks } from "@/lib/cases/deep-check-worker";
import { storageClient } from "@/lib/storage/server";
import { limitReply, reserveOwner } from "@/shared/budget/budget";

export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };
const body = z.object({ runs: z.array(deepCheckRunInput).min(1).max(2) });
const isId = (id: string) => z.uuid().safeParse(id).success;

export async function GET(request: Request, { params }: Context) {
  return ownerRoute(request, "/api/cases/[id]/deep-check/jobs", async owner => {
    const { id } = await params;
    if (!isId(id)) return privateJson({ error: "not_found" }, 404);
    const db = storageClient();
    const { data: item, error: caseError } = await db.from("wallet_cases").select("id").eq("id", id).eq("owner_id", owner).maybeSingle();
    if (caseError) throw caseError;
    if (!item) return privateJson({ error: "not_found" }, 404);
    const { data: jobs, error } = await db.from("wallet_deep_check_jobs").select(deepCheckJobFields)
      .eq("owner_id", owner).eq("case_id", id).order("created_at", { ascending: false }).limit(24);
    if (error) throw error;
    return privateJson({ jobs });
  });
}

export async function POST(request: Request, { params }: Context) {
  return ownerRoute(request, "/api/cases/[id]/deep-check/jobs", async owner => {
    const { id } = await params;
    if (!isId(id)) return privateJson({ error: "not_found" }, 404);
    const checked = body.safeParse(await readJsonBody(request));
    if (!checked.success) return privateJson({ error: checkInputError(checked.error) }, 400);
    const { runs } = checked.data;
    if (new Set(runs.map(run => run.runId)).size !== runs.length || new Set(runs.map(run => run.address)).size !== runs.length) {
      return privateJson({ error: "invalid_address" }, 400);
    }
    // Each job reads the sources: one unit of the owner pool per job (C-11, C-35).
    const refused = await reserveOwner(runs.length);
    if (refused) return limitReply(refused);
    const db = storageClient();
    const { data, error } = await db.rpc("enqueue_wallet_deep_checks", {
      p_owner: owner, p_case: id, p_runs: runs.map(run => ({ id: run.runId, address: run.address, ...(run.period && { period: run.period }) })),
    });
    if (error) throw error;
    if (data.error) return privateJson({ error: data.error }, data.error === "not_found" ? 404 : ["invalid_address", "invalid_period"].includes(data.error) ? 400 : 409);
    const ids = data.ids as string[];
    after(() => processDeepChecks(ids));
    const { data: jobs, error: jobsError } = await db.from("wallet_deep_check_jobs").select(deepCheckJobFields)
      .eq("case_id", id).eq("owner_id", owner).in("id", ids);
    if (jobsError) throw jobsError;
    return privateJson({ jobs }, 202);
  });
}
