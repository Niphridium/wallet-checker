import { createHash } from "node:crypto";
import { renderToBuffer } from "@react-pdf/renderer";
import { validateAddress } from "@/lib/chains/address";
import { DEFAULT_LANG, getDict, href, isLang } from "@/lib/i18n";
import { addressErrorText } from "@/lib/i18n/report";
import { ReportDocument } from "@/lib/pdf/ReportDocument";
import { clientIp, LIMITS, rateLimit } from "@/lib/rate-limit";
import { buildReport } from "@/lib/risk/engine";

/**
 * GET /<lang>/report/<адрес>/pdf — PDF-отчёт по проверке на языке страницы.
 * Пока бесплатно (тестовый режим). После подключения оплаты здесь будет
 * проверка оплаченного заказа.
 */
export async function GET(request: Request, ctx: RouteContext<"/[lang]/report/[id]/pdf">) {
  const { id, lang: rawLang } = await ctx.params;
  const lang = isLang(rawLang) ? rawLang : DEFAULT_LANG;
  const d = getDict(lang);

  const rl = rateLimit(`pdf:${clientIp(request.headers)}`, LIMITS.pdf);
  if (!rl.ok) {
    return new Response(d.pdf.rateLimit(rl.retryAfter), {
      status: 429,
      headers: { "Retry-After": String(rl.retryAfter), "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const check = await validateAddress(decodeURIComponent(id));
  if (!check.ok) {
    return Response.json({ error: check.error, message: addressErrorText(check, lang) }, { status: 400 });
  }

  const report = await buildReport(check.address);
  const reportHash = createHash("sha256").update(JSON.stringify(report)).digest("hex");
  const origin = new URL(request.url).origin;

  // ReportDocument — обычная функция, возвращающая <Document>; вызываем напрямую
  const buffer = await renderToBuffer(
    ReportDocument({ report, lang, meta: { reportHash, onlineUrl: `${origin}${href(`/report/${report.address}`, lang)}` } }),
  );

  const date = report.generatedAt.slice(0, 10);
  const filename = `${d.pdf.fileName}_${report.address}_${date}.pdf`;
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Report-Sha256": reportHash,
    },
  });
}
