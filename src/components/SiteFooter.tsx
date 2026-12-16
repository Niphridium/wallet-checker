import Link from "next/link";
import { Disclaimer } from "@/components/Disclaimer";
import { BrandMark, BrandName } from "@/components/ui/Brand";
import { getDict, href, type Lang } from "@/lib/i18n";
import type { Dict } from "@/lib/i18n/ru";
import { LEGAL_NAV, NAV } from "@/lib/site/config";

type Column = { title: string; links: readonly { href: string; key: keyof Dict["nav"] }[] };

/** Подвал: имя и назначение, колонки «Сервис» и «Документы», оговорка. */
export function SiteFooter({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  const columns: Column[] = [
    { title: d.nav.service, links: NAV },
    { title: d.nav.documents, links: LEGAL_NAV },
  ];
  return (
    <footer className="mt-auto border-t border-rule bg-surface">
      <div className="mx-auto grid w-full max-w-6xl gap-8 px-5 py-10 sm:grid-cols-[1fr_auto_auto] sm:gap-16 sm:px-7">
        <div>
          <p translate="no" className="flex items-center gap-2 text-lg font-semibold">
            <BrandMark size={22} />
            <BrandName lang={lang} />
          </p>
          <p className="mt-2 max-w-[40ch] text-ink-soft">{d.site.tagline}.</p>
          <Disclaimer lang={lang} className="mt-4" />
        </div>
        {columns.map((column) => (
          <nav key={column.title} aria-label={column.title}>
            <p className="text-sm font-semibold">{column.title}</p>
            <ul className="mt-2">
              {column.links.map((link) => (
                <li key={link.href}>
                  <Link href={href(link.href, lang)} className="inline-flex min-h-11 min-w-11 items-center text-ink-soft transition-colors duration-150 hover:text-ink">
                    {d.nav[link.key]}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
    </footer>
  );
}
