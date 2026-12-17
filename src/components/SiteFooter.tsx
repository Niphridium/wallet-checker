import Link from "next/link";
import { Disclaimer } from "@/components/Disclaimer";
import { BrandMark, BrandName } from "@/components/ui/Brand";
import { getDict, href, type Lang } from "@/lib/i18n";
import { LEGAL_NAV, NAV } from "@/lib/site/config";

/** Подвал «Стеклянного пульта»: знак и строка о том, что отчёт информационный; справа разделы сайта и документы. */
export function SiteFooter({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  return (
    <footer className="mx-auto mt-auto w-full max-w-site px-4">
      <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-3 border-t border-line-strong pt-5 pb-7">
        <div className="min-w-0">
          <Link href={href("/", lang)} translate="no" className="inline-flex h-11 items-center gap-2 text-base font-extrabold tracking-tight text-ink">
            <BrandMark />
            <BrandName lang={lang} />
          </Link>
          <Disclaimer lang={lang} />
        </div>
        <nav aria-label={d.nav.mainNav}>
          <ul className="-mx-2.5 flex flex-wrap">
            {[...NAV, ...LEGAL_NAV].map((link) => (
              <li key={link.href}>
                <Link href={href(link.href, lang)} className="inline-flex min-h-11 items-center px-2.5 text-sm font-semibold text-ink-soft transition-colors duration-150 hover:text-ink">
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
