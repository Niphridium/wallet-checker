import { z } from "zod";
import { caseRequest, caseResponse } from "@/lib/cases/server";
import { storageClient } from "@/lib/storage/server";

type Context = { params: Promise<{ id: string; runId: string }> };
const ids = z.object({ id: z.uuid(), runId: z.uuid() });

export async function PATCH(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const parsed = ids.safeParse(await params);
    if (!parsed.success) return caseResponse({ error: "not_found" }, 404);
    const { data, error } = await storageClient().rpc("stop_wallet_deep_check", {
      p_owner: owner, p_case: parsed.data.id, p_id: parsed.data.runId,
    });
    if (error) throw error;
    return data === "stopped" ? caseResponse({ state: data })
      : caseResponse({ error: data }, data === "not_found" ? 404 : 409);
  });
}

export async function GET(request: Request, { params }: Context) {
  return caseRequest(request, async owner => {
    const parsed = ids.safeParse(await params);
    if (!parsed.success) return caseResponse({ error: "not_found" }, 404);
    const { data, error } = await storageClient().from("wallet_deep_check_jobs").select("checkpoint_rows")
      .eq("owner_id", owner).eq("case_id", parsed.data.id).eq("id", parsed.data.runId).eq("state", "stopped").maybeSingle();
    if (error) throw error;
    return data ? caseResponse({ rows: data.checkpoint_rows }) : caseResponse({ error: "not_found" }, 404);
  });
}
