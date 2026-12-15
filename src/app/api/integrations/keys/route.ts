import { z } from "zod";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { issueIntegrationKey } from "@/lib/integrations/key-access";
import { integrationScopes } from "@/lib/integrations/model";
import { storageClient } from "@/lib/storage/server";

const newKey = z.object({
  label: z.string().trim().min(1).max(60), days: z.union([z.literal(30), z.literal(90)]),
  scope: z.enum(integrationScopes).default("reports:read"),
}).strict();
const revokeKey = z.object({ id: z.uuid() }).strict();

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const { data, error } = await storageClient().from("wallet_report_api_keys")
      .select("id,label,created_at,expires_at,scope").eq("owner_id", owner).is("revoked_at", null)
      .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(10);
    if (error) throw error;
    return caseResponse({ keys: data });
  });
}

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const parsed = newKey.safeParse(await caseBody(request));
    if (!parsed.success) return caseResponse({ error: "invalid_key" }, 400);
    const { label, days, scope } = parsed.data;
    const { id, secret, hash } = issueIntegrationKey();
    const { data, error } = await storageClient().rpc("create_wallet_report_api_key", {
      p_owner: owner, p_key: id, p_label: label, p_hash: hash, p_days: days, p_scope: scope,
    });
    if (error) throw error;
    if (data === "limit") return caseResponse({ error: "key_limit" }, 409);
    if (data !== "created") return caseResponse({ error: "unavailable" }, 503);
    return caseResponse({ id, secret }, 201);
  });
}

export async function PATCH(request: Request) {
  return caseRequest(request, async owner => {
    const parsed = revokeKey.safeParse(await caseBody(request));
    if (!parsed.success) return caseResponse({ error: "invalid_key" }, 400);
    const { data, error } = await storageClient().rpc("revoke_wallet_report_api_key", { p_owner: owner, p_key: parsed.data.id });
    if (error) throw error;
    return data ? caseResponse({ id: parsed.data.id }) : caseResponse({ error: "not_found" }, 404);
  });
}
