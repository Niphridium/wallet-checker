"use client";

import { useRouter } from "next/navigation";
import { getDict, otherLang, type Lang } from "@/lib/i18n";

/**
 * Переключатель языка: ведёт на ту же страницу на другом языке (/ru/pricing → /en/pricing).
 * Путь берём из window в момент клика (usePathname в layout блокировал бы пререндер);
 * в разметке — ссылка на главную другого языка, чтобы работала и без JS.
 * tone="nav" — на тёмной капсуле (текущий язык светлый, другой приглушён), "plain" — в белом меню.
 */
export function LangSwitch({ lang, tone = "plain" }: { lang: Lang; tone?: "nav" | "plain" }) {
  const d = getDict(lang);
  const other = otherLang(lang);
  const router = useRouter();
  return (
    <a
      href={`/${other}`}
      hrefLang={other}
      onClick={(e) => {
        e.preventDefault();
        const rest = window.location.pathname.replace(/^\/(ru|en)(?=\/|$)/, "");
        router.push(`/${other}${rest}${window.location.search}${window.location.hash}`);
      }}
      aria-label={d.nav.switchTo}
      className={`group inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-bold transition-colors duration-150 ${tone === "nav"
        ? "text-nav-muted hover:bg-nav-chip" : "text-ink-soft hover:bg-surface-2"}`}
    >
      <span className={tone === "nav" ? "text-on-nav" : "text-ink"}>{d.short}</span>
      <span aria-hidden>/</span>
      <span className={tone === "nav" ? "group-hover:text-on-nav" : "group-hover:text-ink"}>{getDict(other).short}</span>
    </a>
  );
}
