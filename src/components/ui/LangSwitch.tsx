"use client";

import { useRouter } from "next/navigation";
import { getDict, otherLang, type Lang } from "@/lib/i18n";

/**
 * Переключатель языка: ведёт на ту же страницу на другом языке (/ru/pricing → /en/pricing).
 * Путь берём из window в момент клика (usePathname в layout блокировал бы пререндер);
 * в разметке — ссылка на главную другого языка, чтобы работала и без JS.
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
      className="inline-flex min-h-11 items-center gap-2 rounded border border-control px-3 text-sm font-medium text-ink-soft transition-colors duration-150 hover:border-ink hover:bg-surface-2 hover:text-ink"
    >
      <span className="text-ink">{d.short}</span>
      <span aria-hidden className="text-ink-mute">/</span>
      <span>{getDict(other).short}</span>
    </a>
  );
}
