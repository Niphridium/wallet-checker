import Link from "next/link";
import { Disclaimer } from "@/components/Disclaimer";
import { BrandMark, BrandName } from "@/components/ui/Brand";
import { getDict, href, type Lang } from "@/lib/i18n";
import { LEGAL_NAV, NAV } from "@/lib/site/config";

/** Подвал: знак и строка о том, что отчёт информационный; справа разделы сайта и документы. */
export function SiteFooter({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  return (
    <footer className="mt-auto border-t border-rule">
      <div className="mx-auto flex w-full max-w-site flex-wrap items-center justify-between gap-x-10 gap-y-3 px-4 pt-5 pb-7">
        <div className="min-w-0">
          <Link href={href("/", lang)} translate="no" className="inline-flex tap items-center gap-2 text-base text-ink">
            <BrandMark />
            <BrandName lang={lang} />
          </Link>
          <Disclaimer lang={lang} />
        </div>
        <nav aria-label={d.nav.mainNav}>
          <ul className="-mx-2.5 flex flex-wrap">
            {[...NAV, ...LEGAL_NAV].map((link) => (
              <li key={link.href}>
                <Link href={href(link.href, lang)} className="inline-flex tap items-center px-2.5 text-sm font-medium text-ink-soft transition-colors duration-150 hover:text-ink">
                  {d.nav[link.key]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
