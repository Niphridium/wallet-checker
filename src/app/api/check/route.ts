import { z } from "zod";
import { validateAddress } from "@/lib/chains/address";
import { DEFAULT_LANG, getDict, isLang } from "@/lib/i18n";
import { addressErrorText } from "@/lib/i18n/report";
import { clientIp, LIMITS, rateLimit } from "@/lib/rate-limit";
import { buildReport } from "@/lib/risk/engine";

const Body = z.object({ address: z.string().max(100), lang: z.enum(["ru", "en"]).optional() });

/** POST /api/check { address, lang? } → { id, report }. Тексты ошибок — на языке lang (по умолчанию ru). */
export async function POST(request: Request) {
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
  return Response.json({ id: report.id, report });
}
