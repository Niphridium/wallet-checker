import Link from "next/link";
import { Disclaimer } from "@/components/Disclaimer";
import { Mark } from "@/components/SiteHeader";
import { getDict, href, type Lang } from "@/lib/i18n";
import { LEGAL_NAV, NAV, SITE } from "@/lib/site/config";

export function SiteFooter({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  const service = NAV.map((n) => ({ href: href(n.href, lang), label: d.nav[n.key] }));
  const docs = [
    ...LEGAL_NAV.map((n) => ({ href: href(n.href, lang), label: d.nav[n.key] })),
    ...(SITE.contactEmail ? [{ href: `mailto:${SITE.contactEmail}`, label: d.nav.contact }] : []),
  ];
  return (
    <footer className="relative mt-auto overflow-hidden border-t border-rule">
      <div className="glow -bottom-40 left-1/2 h-72 w-[40rem] -translate-x-1/2 bg-brand/30" aria-hidden />
      <div className="relative mx-auto grid w-full max-w-6xl gap-10 px-5 py-16 sm:grid-cols-[1fr_auto_auto] sm:gap-20 sm:px-7">
        <div>
          <p className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <Mark size={24} />
            {d.site.name}
          </p>
          <p className="mt-3 max-w-[40ch] text-ink-soft">
            {d.site.tagline}.
          </p>
          <Disclaimer lang={lang} className="mt-6" />
        </div>
        <FooterCol title={d.nav.service} links={service} />
        <FooterCol title={d.nav.documents} links={docs} />
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: { href: string; label: string }[] }) {
  return (
    <nav aria-label={title}>
      <p className="text-lg font-medium">{title}</p>
      <ul className="mt-4 space-y-3">
        {links.map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="text-ink-soft transition-colors hover:text-brand">
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
