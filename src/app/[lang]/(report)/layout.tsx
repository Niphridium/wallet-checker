import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { Viewport } from "next";
import type { ReactNode } from "react";
import { SecondFactorGate } from "@/components/SecondFactor";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { BrandMark, BrandName } from "@/components/ui/Brand";
import { LangSwitch } from "@/components/ui/LangSwitch";
import { getDict, href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { LEGAL_NAV } from "@/lib/site/config";
import { REPORT } from "@/lib/ui/palette";
import { serif } from "../serif";

export const viewport: Viewport = { colorScheme: "light", themeColor: REPORT.paper };

/**
 * The report opens for guests too: the public header and footer, without the workspace menu. The owner's actions on it
 * call signed-in routes, so a session without a recent app code sees the code step first, as in the workspace (C-05).
 * Without a session the gate renders the report unchanged.
 * The report leaves the tool, so the whole page takes the light theme (`data-theme`, globals.css): what the reader sees
 * matches the PDF. Phone: a 48 px header that stays on top (← · NEXUS · RU/EN), a short footer, and room at the bottom
 * for the report's fixed «Скачать PDF» bar.
 */
export default async function ReportLayout({ children, params }: { children: ReactNode; params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const d = getDict(lang);
  const url = process.env.SUPABASE_URL, publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <div data-theme="report" className={`${serif.variable} flex flex-1 flex-col bg-paper text-ink`}>
    <div className="max-sm:hidden"><SiteHeader lang={lang} url={url} publicKey={publicKey} /></div>
    <header className="sticky top-0 z-30 border-b border-rule bg-paper px-1.5 sm:hidden">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:inline-flex focus:tap focus:items-center focus:rounded-field focus:bg-brand focus:px-4 focus:font-medium focus:text-brand-ink">
        {d.nav.skip}
      </a>
      <div className="grid h-12 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        <Link href={href("/", lang)} aria-label={d.report.back} className="grid size-11 place-items-center text-ink">
          <ArrowLeft aria-hidden className="size-5" />
        </Link>
        <Link href={href("/", lang)} translate="no" className="flex h-11 items-center gap-2 px-2 text-base text-ink">
          <BrandMark /><BrandName lang={lang} />
        </Link>
        <div className="justify-self-end"><LangSwitch lang={lang} /></div>
      </div>
    </header>
    <main id="main" className="flex flex-1 flex-col">
      <SecondFactorGate url={url} publicKey={publicKey} lang={lang}>{children}</SecondFactorGate>
    </main>
    <div className="mt-auto max-sm:hidden"><SiteFooter lang={lang} /></div>
    <footer className="mx-4 mt-6 grid gap-1.5 border-t border-rule pt-4 sm:hidden">
      <p className="type-small text-ink-soft text-pretty">{d.site.disclaimer}</p>
      <nav aria-label={d.nav.mainNav}>
        <ul className="flex flex-wrap gap-x-4.5">
          {[{ href: "/about", key: "about" } as const, ...LEGAL_NAV].map((link) => (
            <li key={link.href}>
              <Link href={href(link.href, lang)} className="inline-flex tap items-center text-sm font-medium text-ink-soft">{d.nav[link.key]}</Link>
            </li>
          ))}
        </ul>
      </nav>
    </footer>
    <div aria-hidden className="h-18 shrink-0 lg:hidden" />
  </div>;
}
