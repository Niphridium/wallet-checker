import type { Chain } from "@/lib/risk/types";
import { en } from "./en";
import { ru, type Dict } from "./ru";

export type Lang = "ru" | "en";
export const LANGS: Lang[] = ["en", "ru"];
/** Основной язык сайта — английский; русский доступен через переключатель. */
export const DEFAULT_LANG: Lang = "en";

const DICTS: Record<Lang, Dict> = { ru, en };

export function isLang(x: string | undefined): x is Lang {
  return x === "ru" || x === "en";
}

export function getDict(lang: Lang): Dict {
  return DICTS[lang];
}

export function sourceDisplayName(id: keyof Dict["sourceName"], chain: Chain | undefined, lang: Lang) {
  if (id === "onchain" && chain === "bitcoin") return lang === "ru" ? "История транзакций Bitcoin" : "Bitcoin transaction history";
  return getDict(lang).sourceName[id];
}

export function otherLang(lang: Lang): Lang {
  return lang === "ru" ? "en" : "ru";
}

/** Путь с префиксом языка: href("/pricing", "en") → "/en/pricing" */
export function href(path: string, lang: Lang): string {
  const p = path.startsWith("/") ? path : `/${path}`;
  return `/${lang}${p === "/" ? "" : p}`;
}

/* ---------- форматирование чисел и дат под язык ---------- */

export function fmtUsdt(n: number, lang: Lang): string {
  return n.toLocaleString(DICTS[lang].locale, { maximumFractionDigits: n < 100 ? 2 : 0 });
}

/** Display the precision of the asset held in a saved address snapshot. */
export function fmtBalance(amount: number | undefined, asset: "BTC" | "TRX" | "USDT", lang: Lang, compact = false) {
  if (amount === undefined || !Number.isFinite(amount) || amount < 0) return "—";
  if (compact && amount >= 10_000) {
    return "≈" + amount.toLocaleString(DICTS[lang].locale, { notation: "compact", maximumSignificantDigits: 3 });
  }
  return amount.toLocaleString(DICTS[lang].locale, { maximumFractionDigits: asset === "BTC" ? 8 : 6 });
}

/** Дата и время не рвутся на строки: пробелы внутри — неразрывные (spec 3.9). */
const keepTogether = (text: string) => text.replace(/\s/g, "\u00a0");

export function fmtDate(ms: number | undefined, lang: Lang, style: "short" | "long" = "short"): string {
  if (!ms) return "—";
  return keepTogether(new Date(ms).toLocaleDateString(DICTS[lang].locale, {
    day: "numeric",
    month: style === "long" ? "long" : "short",
    year: "numeric",
    timeZone: "UTC",
  }));
}

export function fmtDateTime(iso: string, lang: Lang, showSeconds = false): string {
  return keepTogether(new Date(iso).toLocaleString(DICTS[lang].locale, {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: showSeconds ? "2-digit" : undefined,
  }));
}

/** Русская множественная форма: [1, 2–4, 5+]; английская: [1, many, many]. */
export function plural(n: number, forms: readonly string[], lang: Lang): string {
  if (lang === "en") return n === 1 ? forms[0] : forms[1];
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return forms[0];
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1];
  return forms[2];
}
