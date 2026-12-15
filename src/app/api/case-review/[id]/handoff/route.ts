import { z } from "zod";
import { renderToBuffer } from "@react-pdf/renderer";
import { caseRequest, caseResponse } from "@/lib/cases/server";
import { readReview, readReviewPacket } from "@/lib/cases/review-server";
import { buildCaseHandoff, handoffFilename, handoffFormats, handoffMarkdown } from "@/lib/cases/handoff";
import { CaseHandoffDocument } from "@/lib/pdf/CaseHandoffDocument";

const formatInput = z.enum(handoffFormats);

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return caseRequest(request, async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return caseResponse({ error: "not_found" }, 404);
    const query = new URL(request.url).searchParams;
    const format = formatInput.safeParse(query.get("format") ?? "json");
    if (!format.success) return caseResponse({ error: "invalid_format" }, 400);
    const row = await readReview(id);
    if (!row || row.owner_id !== owner) return caseResponse({ error: "not_found" }, 404);
    if (row.status !== "approved") return caseResponse({ error: "approval_required" }, 409);
    const packet = await readReviewPacket(row);
    const draft = packet && buildCaseHandoff(row.case_id, packet);
    if (!draft) return caseResponse({ error: "unavailable" }, 503);

    const lang = query.get("lang") === "ru" ? "ru" : "en";
    const headers = {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${handoffFilename(draft.caseId, draft.approval.version, format.data)}"`,
    };
    if (format.data === "json") return Response.json(draft, { headers });
    if (format.data === "md") return new Response(handoffMarkdown(draft, lang), { headers: { ...headers, "Content-Type": "text/markdown; charset=utf-8" } });
    const bytes = await renderToBuffer(CaseHandoffDocument({ draft, lang }));
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "application/pdf" } });
  });
}
