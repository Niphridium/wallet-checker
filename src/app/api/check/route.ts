import { z } from "zod";
import { refuseOtherSite } from "@/lib/api/cross-site";
import { validateAddress } from "@/lib/chains/address";
import { DEFAULT_LANG, getDict, href, isLang } from "@/lib/i18n";
import { addressErrorText } from "@/lib/i18n/report";
import { clientIp, LIMITS, rateLimit } from "@/lib/rate-limit";
import { buildReport } from "@/lib/risk/engine";
import { storeCheckSnapshot } from "@/lib/storage/check-snapshots";

// The report is built here; TronGrid suspension waits are bounded for this limit (src/lib/tron/client.ts).
export const maxDuration = 300;

const Body = z.object({ address: z.string().max(100), lang: z.enum(["ru", "en"]).optional() });

/** POST /api/check { address, lang? } → сохранённый снимок и ссылки на страницу и PDF. */
export async function POST(request: Request) {
  const refused = refuseOtherSite(request);
  if (refused) return refused;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    json = null;
  }
  const parsed = Body.safeParse(json);
  const langParam = parsed.success ? parsed.data.lang : undefined;
  const lang = isLang(langParam) ? langParam : DEFAULT_LANG;
  const d = getDict(lang);

  const rl = rateLimit(`check:${clientIp(request.headers)}`, LIMITS.check);
  if (!rl.ok) {
    return Response.json({ error: d.api.rateLimit(rl.retryAfter) }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });
  }
  if (json === null) return Response.json({ error: d.api.badRequest }, { status: 400 });
  if (!parsed.success) return Response.json({ error: d.api.noAddress }, { status: 400 });

  const check = await validateAddress(parsed.data.address);
  if (!check.ok) {
    return Response.json({ error: addressErrorText(check, lang), code: check.error }, { status: 422 });
  }

  const report = await buildReport(check.address);
  const snapshot = await storeCheckSnapshot(report).catch(() => undefined);
  if (!snapshot) return Response.json({ error: d.report.snapshotUnavailable }, { status: 503 });
  const reportPath = `/report/${snapshot.report.id}`;
  return Response.json({
    id: snapshot.report.id,
    report: snapshot.report,
    reportUrl: href(reportPath, lang),
    pdfUrl: href(`${reportPath}/pdf`, lang),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
