import { DEFAULT_LANG, getDict, isLang } from "@/lib/i18n";
import { clientIp, LIMITS, rateLimit } from "@/lib/rate-limit";
import { buildGraph } from "@/lib/risk/graph";
import { graphXlsx, GRAPH_XLSX_TYPE } from "@/lib/risk/graph-xlsx";
import { isCheckId, readCheckSnapshot } from "@/lib/storage/check-snapshots";

export async function GET(request: Request, ctx: RouteContext<"/[lang]/report/[id]/xlsx">) {
  const { id, lang: rawLang } = await ctx.params;
  const lang = isLang(rawLang) ? rawLang : DEFAULT_LANG;
  const d = getDict(lang);
  const headers = { "Cache-Control": "private, no-store" };
  const limit = rateLimit(`xlsx:${clientIp(request.headers)}`, LIMITS.file);
  if (!limit.ok) return Response.json({ error: d.pdf.rateLimit(limit.retryAfter) }, {
    status: 429, headers: { ...headers, "Retry-After": String(limit.retryAfter) },
  });
  if (!isCheckId(id)) return Response.json({ error: d.report.snapshotMissing }, { status: 404, headers });
  const snapshot = await readCheckSnapshot(id).catch(() => undefined);
  if (!snapshot) return snapshot === null
    ? Response.json({ error: d.report.snapshotMissing }, { status: 404, headers })
    : Response.json({ error: d.report.snapshotUnavailable }, { status: 503, headers });
  const { report, digest } = snapshot;
  const bytes = await graphXlsx(buildGraph(report), { id, createdAt: report.generatedAt, chains: [report.chain], digest }, lang);
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...headers, "Content-Type": GRAPH_XLSX_TYPE, "Content-Disposition": `attachment; filename="wallet-graph-${id}.xlsx"`,
      "X-Check-Id": id, "X-Report-Sha256": digest,
    },
  });
}
