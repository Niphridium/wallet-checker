"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getDict, href, otherLang, type Lang } from "@/lib/i18n";
import { NAV } from "@/lib/site/config";

export function SiteHeader({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  const [stuck, setStuck] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);


  const btn = "inline-flex h-11 items-center rounded-lg bg-brand px-5 text-[15px] font-semibold text-brand-ink transition-colors hover:bg-brand/85";

  return (
    <header
      className={`fixed inset-x-0 top-0 z-40 transition-all duration-300 ${
        stuck ? "bg-paper/85 py-3 shadow-[0_8px_30px_-16px_rgb(0_0_0/0.6)] backdrop-blur-md" : "py-5"
      }`}
    >
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 sm:px-7">
        <Link href={href("/", lang)} className="flex items-center gap-2.5 text-lg font-semibold tracking-tight" onClick={() => setOpen(false)}>
          <Mark size={26} />
          {d.site.name}
        </Link>

        <nav aria-label={d.nav.mainNav} className="hidden items-center gap-5 lg:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={href(n.href, lang)} className="text-[15px] text-ink-soft transition-colors hover:text-brand">
              {d.nav[n.key]}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-3 lg:flex">
          <Link href={href("/graphs/new", lang)} className="text-sm font-semibold text-brand">{lang === "ru" ? "Граф" : "Graph"}</Link>
          <Link href={href("/account",lang)} className="text-sm text-ink-soft">{lang === "ru" ? "Кабинет" : "Account"}</Link>
          <LangSwitch lang={lang} />
          <Link href={href("/#check", lang)} className={btn}>
            {d.nav.check}
          </Link>
        </div>

        <div className="flex items-center gap-2 lg:hidden">
          <Link href={href("/graphs/new", lang)} onClick={() => setOpen(false)} className="rounded-md px-2 py-2 text-sm font-semibold text-brand">{lang === "ru" ? "Граф" : "Graph"}</Link>
          <LangSwitch lang={lang} />
          <button
            type="button"
            className="inline-flex size-11 flex-col items-center justify-center gap-1.5 rounded-lg"
            aria-label={open ? d.nav.menuClose : d.nav.menuOpen}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <span className={`block h-0.5 w-6 bg-ink transition-transform ${open ? "translate-y-2 rotate-45" : ""}`} />
            <span className={`block h-0.5 w-6 bg-ink transition-opacity ${open ? "opacity-0" : ""}`} />
            <span className={`block h-0.5 w-6 bg-ink transition-transform ${open ? "-translate-y-2 -rotate-45" : ""}`} />
          </button>
        </div>
      </div>

      {open && (
        <nav aria-label={d.nav.mobileNav} className="mx-auto mt-3 flex w-full max-w-6xl flex-col gap-1 px-5 pb-4 lg:hidden">
          {NAV.map((n) => (
            <Link key={n.href} href={href(n.href, lang)} onClick={() => setOpen(false)} className="rounded-lg px-3 py-3 text-base text-ink-soft hover:bg-surface hover:text-ink">
              {d.nav[n.key]}
            </Link>
          ))}
          <Link href={href("/account",lang)} onClick={()=>setOpen(false)} className="px-3 py-3">{lang === "ru" ? "Кабинет" : "Account"}</Link>
          <Link href={href("/#check", lang)} onClick={() => setOpen(false)} className="mt-2 inline-flex h-12 items-center justify-center rounded-lg bg-brand px-5 font-semibold text-brand-ink">
            {d.nav.check}
          </Link>
        </nav>
      )}
    </header>
  );
}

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
      className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-rule px-3 font-mono text-[13px] font-medium tracking-wider text-ink-soft transition-colors hover:border-brand/60 hover:text-ink"
    >
      <span className="text-ink">{d.short}</span>
      <span aria-hidden className="text-ink-soft/50">/</span>
      <span>{getDict(other).short}</span>
    </a>
  );
}

/** Знак: три засечки шкалы риска. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden className="shrink-0">
      <rect x="1" y="13" width="5" height="8" rx="1.5" fill="var(--safe)" />
      <rect x="8.5" y="8" width="5" height="13" rx="1.5" fill="var(--warn)" />
      <rect x="16" y="2" width="5" height="19" rx="1.5" fill="var(--danger)" />
    </svg>
  );
}
