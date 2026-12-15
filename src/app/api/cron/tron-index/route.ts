import { timingSafeEqual } from "node:crypto";
import { refreshTronTransferIndex } from "@/lib/tron/transfer-index";

export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret ?? ""}`);
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await refreshTronTransferIndex();
    return Response.json(result, { status: result.failed || result.incomplete ? 503 : 200 });
  } catch {
    return Response.json({ error: "TRON index unavailable" }, { status: 503 });
  }
}
