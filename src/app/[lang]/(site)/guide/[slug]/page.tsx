import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Prose } from "@/components/Prose";
import { ButtonLink } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { fmtDate, href, LANGS } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { GUIDE_INDEX, GUIDE_SLUGS, getGuide } from "@/lib/guides";
import { SITE } from "@/lib/site/config";

export function generateStaticParams() {
  return LANGS.flatMap((lang) => GUIDE_SLUGS.map((slug) => ({ lang, slug })));
}

export async function generateMetadata({ params }: PageProps<"/[lang]/guide/[slug]">): Promise<Metadata> {
  const lang = await langFrom(params);
  const { slug } = await params;
  const g = getGuide(lang, slug);
  if (!g) return {};
  return {
    title: g.metaTitle,
    description: g.description,
    alternates: {
      canonical: href(`/guide/${slug}`, lang),
      languages: { ru: `/ru/guide/${slug}`, en: `/en/guide/${slug}`, "x-default": `/en/guide/${slug}` },
    },
    openGraph: { type: "article", title: g.metaTitle, description: g.description, modifiedTime: g.updated },
  };
}

export default async function GuidePage({ params }: PageProps<"/[lang]/guide/[slug]">) {
  const lang = await langFrom(params);
  const { slug } = await params;
  const g = getGuide(lang, slug);
  if (!g) notFound();
  const t = GUIDE_INDEX[lang];
  const url = `${SITE.url}${href(`/guide/${slug}`, lang)}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Article", headline: g.title, description: g.description, dateModified: g.updated, inLanguage: lang, mainEntityOfPage: url, publisher: { "@type": "Organization", name: SITE.name } },
      { "@type": "FAQPage", mainEntity: g.faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) },
      { "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: t.title, item: `${SITE.url}${href("/guide", lang)}` },
        { "@type": "ListItem", position: 2, name: g.title, item: url },
      ] },
    ],
  };

  // The one main button of the page: check an address. A sticky card on a computer, after the article on the phone.
  const check = (
    <section aria-labelledby="guide-check" className="grid gap-3 rounded-window border border-rule bg-surface p-6 shadow-card">
      <h2 id="guide-check" className="text-xl leading-tight font-extrabold tracking-tight text-balance">{t.ctaTitle}</h2>
      <p className="text-ink-soft">{t.ctaText}</p>
      <ButtonLink href={href("/", lang)} variant="primary" fullWidth className="mt-1">{t.checkCta}</ButtonLink>
    </section>
  );

  return (
    <Prose
      title={g.title}
      lede={g.lede}
      updated={`${t.updated} ${fmtDate(Date.parse(g.updated), lang, "long")}`}
      back={{ href: href("/guide", lang), label: t.back }}
      aside={check}
    >
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <div className="prose-wc">
        {g.sections.map((s) => (
          <section key={s.h}>
            <h2>{s.h}</h2>
            {s.p?.map((p) => <p key={p}>{p}</p>)}
            {s.ol && <ol>{s.ol.map((i) => <li key={i}>{i}</li>)}</ol>}
            {s.ul && <ul>{s.ul.map((i) => <li key={i}>{i}</li>)}</ul>}
          </section>
        ))}
      </div>

      <section aria-labelledby="guide-faq" className="mt-10">
        <h2 id="guide-faq" className="text-xl font-extrabold tracking-tight">{t.faqTitle}</h2>
        <div className="mt-2 divide-y divide-rule border-y border-rule">
          {g.faq.map((f) => (
            <Disclosure key={f.q} summary={f.q}>
              <p className="max-w-prose pl-6 text-ink-soft">{f.a}</p>
            </Disclosure>
          ))}
        </div>
      </section>

      <section aria-labelledby="guide-related" className="mt-10">
        <h2 id="guide-related" className="text-xl font-extrabold tracking-tight">{t.relatedTitle}</h2>
        <ul className="mt-2">
          {g.related.map((r) => {
            const rg = getGuide(lang, r);
            return rg ? <li key={r}><Link href={href(`/guide/${r}`, lang)} className="link inline-flex min-h-11 items-center">{rg.title}</Link></li> : null;
          })}
        </ul>
      </section>
    </Prose>
  );
}
