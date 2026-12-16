import { renderToBuffer } from "@react-pdf/renderer";
import { z } from "zod";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { ReportDocument } from "@/lib/pdf/ReportDocument";
import { clientIp, LIMITS, rateLimit } from "@/lib/rate-limit";
import { storageClient } from "@/lib/storage/server";
import type { RiskReport } from "@/lib/risk/types";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // Rendering is the costly part: the same budget per IP as the public PDF.
  const limit = rateLimit(`pdf:${clientIp(request.headers)}`, LIMITS.file);
  if (!limit.ok) return privateJson({ error: "rate_limit" }, 429, { "Retry-After": String(limit.retryAfter) });
  return ownerRoute(request, "/api/saved-reports/[id]/pdf", async owner => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return privateJson({ error: "not_found" }, 404);
    const { data, error } = await storageClient().from("wallet_reports").select("report,digest").eq("id", id.data).eq("owner_id", owner).maybeSingle();
    if (error) throw error;
    if (!data) return privateJson({ error: "not_found" }, 404);
    const lang = new URL(request.url).searchParams.get("lang") === "ru" ? "ru" : "en";
    const bytes = await renderToBuffer(ReportDocument({ report: data.report as RiskReport, lang, meta: {
      reportHash: data.digest, onlineUrl: new URL(`/${lang}/account`, request.url).href, savedSnapshotId: id.data,
    } }));
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="wallet-report-${id.data}.pdf"`, "Cache-Control": "private, no-store" } });
  });
}
