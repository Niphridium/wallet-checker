"use client";

import { useRouter } from "next/navigation";
import { getDict, otherLang, type Lang } from "@/lib/i18n";

/**
 * Переключатель языка: ведёт на ту же страницу на другом языке (/ru/pricing → /en/pricing).
 * Путь берём из window в момент клика (usePathname в layout блокировал бы пререндер);
 * в разметке — ссылка на главную другого языка, чтобы работала и без JS.
 * Текущий язык яркий, другой приглушён.
 */
export function LangSwitch({ lang }: { lang: Lang }) {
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
      className="group inline-flex tap shrink-0 items-center gap-1.5 rounded-field px-2.5 text-sm font-medium text-ink-mute transition-colors duration-150 hover:bg-surface-2"
    >
      <span className="text-ink">{d.short}</span>
      <span aria-hidden>/</span>
      <span className="group-hover:text-ink">{getDict(other).short}</span>
    </a>
  );
}
