import { timingSafeEqual } from "node:crypto";
import {
  alertDeliveryStatus, alertSigningSecret, allowedWebhook, postAlert, signedAlert, webhookMaster, type AlertDelivery,
} from "@/lib/integrations/alert-webhooks";
import { storageClient, storageConfigured } from "@/lib/storage/server";

export const maxDuration = 60;

export async function GET(request: Request) {
  const expected = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`);
  const provided = Buffer.from(request.headers.get("authorization") ?? "");
  if (!process.env.CRON_SECRET || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const master = webhookMaster();
  if (!master) return Response.json({ status: "disabled" });
  if (!storageConfigured()) return Response.json({ error: "Storage unavailable" }, { status: 503 });

  const db = storageClient();
  const { data, error } = await db.rpc("claim_wallet_alert_deliveries");
  if (error) return Response.json({ error: "Cannot claim deliveries" }, { status: 503 });
  const deliveries = (data ?? []) as AlertDelivery[];
  const counts = { delivered: 0, pending: 0, failed: 0, cancelled: 0, errors: 0 };
  for (let offset = 0; offset < deliveries.length; offset += 5) {
    await Promise.all(deliveries.slice(offset, offset + 5).map(async delivery => {
      const { data: lease, error: leaseError } = await db.from("wallet_alert_deliveries").select("event_id")
        .eq("event_id", delivery.event_id).eq("lease_id", delivery.lease_id).eq("status", "pending").maybeSingle();
      if (leaseError) { counts.errors++; return; }
      if (!lease) return;

      const target = allowedWebhook(delivery.owner_id);
      let httpStatus: number | null = null;
      let status: keyof Omit<typeof counts, "errors"> = "cancelled";
      if (target?.href === delivery.endpoint) {
        try {
          const secret = alertSigningSecret(master, delivery.owner_id, delivery.generation);
          const message = signedAlert(delivery, secret, Math.floor(Date.now() / 1000));
          httpStatus = await postAlert(target, message);
        } catch {
          // Temporary transport failures retain the event for the next run.
        }
        status = alertDeliveryStatus(delivery.attempts, httpStatus);
      }
      const { data: saved, error: writeError } = await db.from("wallet_alert_deliveries").update({
        status, http_status: httpStatus, lease_id: null, lease_until: null,
        next_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      }).eq("event_id", delivery.event_id).eq("lease_id", delivery.lease_id)
        .eq("status", "pending").select("event_id").maybeSingle();
      if (writeError) counts.errors++;
      else if (saved) counts[status]++;
    }));
  }
  return Response.json(counts, { status: counts.errors ? 503 : 200 });
}
