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

export function fmtDate(ms: number | undefined, lang: Lang, style: "short" | "long" = "short"): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString(DICTS[lang].locale, {
    day: "numeric",
    month: style === "long" ? "long" : "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function fmtDateTime(iso: string, lang: Lang): string {
  return new Date(iso).toLocaleString(DICTS[lang].locale, {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Русская множественная форма: [1, 2–4, 5+]; английская: [1, many, many]. */
export function plural(n: number, forms: readonly string[], lang: Lang): string {
  if (lang === "en") return n === 1 ? forms[0] : forms[1];
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return forms[0];
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1];
  return forms[2];
}
