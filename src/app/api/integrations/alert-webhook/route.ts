import { z } from "zod";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { alertEvent, alertSigningSecret, allowedWebhook, webhookMaster } from "@/lib/integrations/alert-webhooks";
import { storageClient } from "@/lib/storage/server";

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const db = storageClient();
    const [subscription, deliveries] = await Promise.all([
      db.from("wallet_alert_webhooks").select("generation,endpoint").eq("owner_id", owner).eq("active", true).maybeSingle(),
      db.from("wallet_alert_deliveries").select("event_id,chain,event_at,status,attempts,http_status,next_at,lease_until")
        .eq("owner_id", owner).order("event_at", { ascending: false }).order("event_id", { ascending: false }).limit(20),
    ]);
    if (subscription.error || deliveries.error) throw subscription.error ?? deliveries.error;
    const target = webhookMaster() ? allowedWebhook(owner)?.href ?? null : null;
    const now = Date.now();
    const recent = (deliveries.data ?? []).map(({ next_at, lease_until, ...row }) => {
      const phase = row.status !== "pending" ? row.status
        : lease_until ? (Date.parse(lease_until) > now ? "sending" : "unconfirmed")
        : row.attempts ? "retry" : "pending";
      return { ...row, phase, retry_after: phase === "retry" ? next_at : null, event: alertEvent(row) };
    });
    return caseResponse({ target, subscription: subscription.data, deliveries: recent });
  });
}

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const input = z.object({ confirm: z.literal(true) }).strict().safeParse(await caseBody(request));
    if (!input.success) return caseResponse({ error: "confirmation_required" }, 400);
    const master = webhookMaster();
    const target = allowedWebhook(owner);
    if (!master || !target) return caseResponse({ error: "receiver_unavailable" }, 409);
    const { data: generation, error } = await storageClient().rpc("enable_wallet_alert_webhook", {
      p_owner: owner, p_endpoint: target.href,
    });
    if (error) throw error;
    if (!generation) return caseResponse({ error: "already_enabled" }, 409);
    return caseResponse({ secret: alertSigningSecret(master, owner, generation) }, 201);
  });
}

export async function PATCH(request: Request) {
  return caseRequest(request, async owner => {
    const input = z.object({ generation: z.uuid() }).strict().safeParse(await caseBody(request));
    if (!input.success) return caseResponse({ error: "invalid_subscription" }, 400);
    const { data, error } = await storageClient().rpc("disable_wallet_alert_webhook", {
      p_owner: owner, p_generation: input.data.generation,
    });
    if (error) throw error;
    return data ? caseResponse({ disabled: true }) : caseResponse({ error: "not_found" }, 404);
  });
}
