import { rejectUnlessCron } from "@/lib/cron-auth";
import { refreshTronTransferIndex } from "@/lib/tron/transfer-index";

export const maxDuration = 300;

export async function GET(request: Request) {
  const rejected = rejectUnlessCron(request);
  if (rejected) return rejected;
  try {
    const result = await refreshTronTransferIndex();
    return Response.json(result, { status: result.failed || result.incomplete ? 503 : 200 });
  } catch {
    return Response.json({ error: "TRON index unavailable" }, { status: 503 });
  }
}
