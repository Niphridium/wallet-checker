import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Prose } from "@/components/Prose";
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

  return (
    <Prose title={g.title} lede={g.lede} updated={`${t.updated} ${fmtDate(Date.parse(g.updated), lang, "long")}`}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <p className="not-prose"><Link href={href("/guide", lang)} className="text-sm text-ink-soft transition-colors hover:text-brand">← {t.all}</Link></p>
      {g.sections.map((s) => (
        <section key={s.h}>
          <h2>{s.h}</h2>
          {s.p?.map((p) => <p key={p}>{p}</p>)}
          {s.ol && <ol>{s.ol.map((i) => <li key={i}>{i}</li>)}</ol>}
          {s.ul && <ul>{s.ul.map((i) => <li key={i}>{i}</li>)}</ul>}
        </section>
      ))}
      <p className="not-prose mt-8">
        <Link href={href("/", lang)} className="inline-flex items-center rounded-full bg-brand px-5 py-2.5 font-medium text-paper transition-opacity hover:opacity-90">{t.checkCta}</Link>
      </p>
      <h2>{t.faqTitle}</h2>
      {g.faq.map((f) => (
        <details key={f.q} className="not-prose mb-3 rounded-xl border border-rule p-4">
          <summary className="cursor-pointer font-medium">{f.q}</summary>
          <p className="mt-2 text-ink-soft">{f.a}</p>
        </details>
      ))}
      <h2>{t.relatedTitle}</h2>
      <ul>
        {g.related.map((r) => {
          const rg = getGuide(lang, r);
          return rg ? <li key={r}><Link href={href(`/guide/${r}`, lang)}>{rg.title}</Link></li> : null;
        })}
      </ul>
    </Prose>
  );
}
