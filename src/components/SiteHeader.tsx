"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/ui/Brand";
import { ButtonLink } from "@/components/ui/Button";
import { LangSwitch } from "@/components/ui/LangSwitch";
import { getDict, href, type Lang } from "@/lib/i18n";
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

  return (
    <header
      className={`fixed inset-x-0 top-0 z-40 transition-all duration-300 ${
        stuck ? "bg-paper py-3 shadow-pop" : "py-5"
      }`}
    >
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 sm:px-7">
        <Link href={href("/", lang)} className="flex items-center gap-2.5 text-lg font-semibold tracking-tight" onClick={() => setOpen(false)}>
          <BrandMark size={26} />
          {d.site.name}
        </Link>

        <nav aria-label={d.nav.mainNav} className="hidden items-center gap-5 lg:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={href(n.href, lang)} className="text-base text-ink-soft transition-colors hover:text-brand">
              {d.nav[n.key]}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-3 lg:flex">
          <Link href={href("/graphs/new", lang)} className="text-sm font-semibold text-brand">{lang === "ru" ? "Граф" : "Graph"}</Link>
          <Link href={href("/account",lang)} className="text-sm text-ink-soft">{lang === "ru" ? "Кабинет" : "Account"}</Link>
          <LangSwitch lang={lang} />
          <ButtonLink href={href("/#check", lang)} variant="primary">
            {d.nav.check}
          </ButtonLink>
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
