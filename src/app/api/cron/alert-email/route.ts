import { timingSafeEqual } from "node:crypto";
import { confirmedRecipient, emailConfig, sendDigest } from "@/lib/integrations/alert-email";
import { storageClient } from "@/lib/storage/server";

export const maxDuration = 120;

type Claim = { owner_id: string; generation: string; lease: string; cutoff: string };

export async function GET(request: Request) {
  const expected = Buffer.from("Bearer " + process.env.CRON_SECRET);
  const provided = Buffer.from(request.headers.get("authorization") ?? "");
  if (!process.env.CRON_SECRET || expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const config = emailConfig();
  if (!config) return Response.json({ status: "disabled" });
  const db = storageClient();
  const totals = { accepted: 0, skipped: 0, failed: 0 };
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const { data, error } = await db.rpc("claim_wallet_alert_email");
    if (error) return Response.json({ error: "claim_failed" }, { status: 503 });
    if (!data?.length) break;
    for (const claim of data as Claim[]) {
      if (Date.now() >= deadline) break;
      const { owner_id, generation, lease, cutoff } = claim;
      const match = { owner_id, generation, lease };
      try {
        const account = await db.auth.admin.getUserById(owner_id);
        if (account.error) throw account.error;
        const recipient = confirmedRecipient(account.data.user);
        const subscription = await db.from("wallet_alert_email").select("since_at,locale,email_hash")
          .match(match).maybeSingle();
        if (subscription.error) throw subscription.error;
        const row = subscription.data;
        if (!row || !recipient || recipient.hash !== row.email_hash) { totals.skipped++; continue; }
        const { count, error } = await db.from("wallet_monitor_events").select("id", { head: true, count: "exact" })
          .eq("owner_id", owner_id).eq("status","new").gte("created_at",row.since_at).lt("created_at",cutoff);
        if (error || count === null) throw new Error("count_failed");
        if (!count) { totals.skipped++; continue; }
        const active = await db.from("wallet_alert_email").select("owner_id").match(match)
          .gt("lease_until",new Date().toISOString()).maybeSingle();
        if (active.error) throw active.error;
        if (!active.data) { totals.skipped++; continue; }
        const accepted = await sendDigest(config,recipient.email,generation,new Date(cutoff).toISOString().slice(0,10),row.locale === "ru",count);
        if (!accepted) throw new Error("not_accepted");
        const saved = await db.from("wallet_alert_email").update({
          since_at: cutoff, accepted_at: cutoff, lease: null, lease_until: null, last_failed: false,
        }).match(match);
        if (saved.error) throw saved.error;
        totals.accepted++;
      } catch {
        totals.failed++;
        await db.from("wallet_alert_email").update({ last_failed: true }).match(match);
      }
    }
    if (data.length < 10) break;
  }
  return Response.json(totals, { status: totals.failed ? 503 : 200 });
}
