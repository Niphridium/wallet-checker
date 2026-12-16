import { renderToBuffer } from "@react-pdf/renderer";
import { DEFAULT_LANG, getDict, href, isLang } from "@/lib/i18n";
import { ReportDocument } from "@/lib/pdf/ReportDocument";
import { clientIp, LIMITS, rateLimit } from "@/lib/rate-limit";
import { readCheckSnapshot } from "@/lib/storage/check-snapshots";

/**
 * GET /<lang>/report/<checkId>/pdf — PDF из того же снимка, что и страница отчёта.
 */
export async function GET(request: Request, ctx: RouteContext<"/[lang]/report/[id]/pdf">) {
  const { id, lang: rawLang } = await ctx.params;
  const lang = isLang(rawLang) ? rawLang : DEFAULT_LANG;
  const d = getDict(lang);

  const rl = rateLimit(`pdf:${clientIp(request.headers)}`, LIMITS.file);
  if (!rl.ok) {
    return new Response(d.pdf.rateLimit(rl.retryAfter), {
      status: 429,
      headers: { "Retry-After": String(rl.retryAfter), "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const snapshot = await readCheckSnapshot(id).catch(() => undefined);
  const noStore = { "Cache-Control": "private, no-store" };
  if (!snapshot) {
    return snapshot === null
      ? Response.json({ error: d.report.snapshotMissing }, { status: 404, headers: noStore })
      : Response.json({ error: d.report.snapshotUnavailable }, { status: 503, headers: noStore });
  }
  const { report, digest } = snapshot;
  const origin = new URL(request.url).origin;

  // ReportDocument — обычная функция, возвращающая <Document>; вызываем напрямую
  const buffer = await renderToBuffer(
    ReportDocument({ report, lang, meta: { reportHash: digest, onlineUrl: `${origin}${href(`/report/${id}`, lang)}` } }),
  );

  const date = report.generatedAt.slice(0, 10);
  const filename = `${d.pdf.fileName}_${report.address}_${date}.pdf`;
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Report-Sha256": digest,
      "X-Check-Id": id,
    },
  });
}
