import { rejectUnlessCron } from "@/lib/cron-auth";
import { activeDeepCheckStates, processDeepChecks } from "@/lib/cases/deep-check-worker";
import { storageClient, storageConfigured } from "@/lib/storage/server";

export const maxDuration = 300;

export async function GET(request: Request) {
  const rejected = rejectUnlessCron(request);
  if (rejected) return rejected;
  if (!storageConfigured()) return Response.json({ error: "Storage unavailable" }, { status: 503 });
  const now = Date.now();
  const { data, error } = await storageClient().from("wallet_deep_check_jobs").select("id")
    .in("state", activeDeepCheckStates).or(`lease_until.is.null,lease_until.lte.${new Date(now).toISOString()}`)
    .order("created_at").limit(8);
  if (error) return Response.json({ error: "Storage read failed" }, { status: 503 });
  await processDeepChecks(data.map(job => job.id), now + 130_000);
  return Response.json({ ok: true });
}
