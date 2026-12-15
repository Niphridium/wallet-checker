import { z } from "zod";
import { caseBody, caseRequest, caseResponse } from "@/lib/cases/server";
import { confirmedRecipient, emailConfig } from "@/lib/integrations/alert-email";
import { storageClient } from "@/lib/storage/server";

export async function GET(request: Request) {
  return caseRequest(request, async (owner, user) => {
    const available = !!emailConfig();
    const recipient = confirmedRecipient(user);
    const { data, error } = await storageClient().from("wallet_alert_email")
      .select("generation,email_hash,locale,accepted_at,last_failed").eq("owner_id", owner).maybeSingle();
    if (error && !available && ["PGRST205","42P01"].includes(error.code)) return caseResponse({ available: false });
    if (error) throw error;
    return caseResponse({ available, verified: !!recipient, subscription: data ? {
      generation: data.generation, matches: recipient?.hash === data.email_hash, locale: data.locale,
      accepted: data.accepted_at, failed: data.last_failed,
    } : null });
  });
}

export async function POST(request: Request) {
  return caseRequest(request, async (owner, user) => {
    const body = z.discriminatedUnion("action", [
      z.object({ action: z.literal("enable"), confirm: z.literal(true), locale: z.enum(["ru","en"]) }).strict(),
      z.object({ action: z.literal("disable"), generation: z.uuid() }).strict(),
    ]).safeParse(await caseBody(request));
    if (!body.success) return caseResponse({ error: "invalid_subscription" }, 400);
    const db = storageClient();
    if (body.data.action === "disable") {
      const { data, error } = await db.from("wallet_alert_email").delete().eq("owner_id", owner)
        .eq("generation", body.data.generation).select("owner_id").maybeSingle();
      if (error) throw error;
      return caseResponse({ disabled: !!data }, data ? 200 : 409);
    }
    if (!emailConfig()) return caseResponse({ error: "disabled" }, 409);
    const recipient = confirmedRecipient(user);
    if (!recipient) return caseResponse({ error: "unverified" }, 403);
    const { error } = await db.from("wallet_alert_email").insert({
      owner_id: owner, locale: body.data.locale, email_hash: recipient.hash,
    });
    if (error?.code === "23505") return caseResponse({ error: "already_subscribed" }, 409);
    if (error) throw error;
    return caseResponse({ enabled: true }, 201);
  });
}
