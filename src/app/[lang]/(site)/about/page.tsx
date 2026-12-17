import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Prose } from "@/components/Prose";
import { DataTable } from "@/components/ui/DataTable";
import { fmtDate, getDict, href, type Lang } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { currentOfac } from "@/lib/ofac/runtime";

export async function generateMetadata({ params }: PageProps<"/[lang]/about">): Promise<Metadata> {
  const d = getDict(await langFrom(params));
  return { title: d.about.metaTitle, description: d.about.metaDescription };
}

export default async function AboutPage({ params }: PageProps<"/[lang]/about">) {
  const lang = await langFrom(params);
  const t = getDict(lang).about;
  const toc = [
    { id: "sources", title: t.sourcesTitle },
    { id: "checks", title: t.checksTitle },
    { id: "score", title: t.scoreTitle },
    { id: "limits", title: t.notTitle },
    { id: "privacy", title: t.privacyTitle },
  ];

  const contents = (
    <nav aria-labelledby="toc-title" className="rounded-card border border-rule bg-surface px-5 pt-4 pb-2 shadow-card">
      <p id="toc-title" className="type-kicker">{t.tocTitle}</p>
      <ol className="mt-1 grid">
        {toc.map((item) => (
          <li key={item.id}>
            <a href={`#${item.id}`} className="link inline-flex min-h-11 items-center text-md font-semibold">{item.title}</a>
          </li>
        ))}
      </ol>
    </nav>
  );

  return (
    <Prose title={t.title} lede={t.lede} aside={contents} asideFirst>
      <div className="prose-wc">
        <h2 id="sources" className="scroll-mt-20">{t.sourcesTitle}</h2>
        <p>{t.sourcesLede}</p>
      </div>
      <div className="mt-4">
        <Suspense fallback={null}><SourcesTable lang={lang} /></Suspense>
      </div>

      <div className="prose-wc mt-10">
        <h2 id="checks" className="scroll-mt-20">{t.checksTitle}</h2>
        <ol>
          {t.checks.map(([strong, rest]) => (
            <li key={strong}>
              <strong>{strong}</strong>
              {rest}
            </li>
          ))}
        </ol>

        <h2 id="score" className="scroll-mt-20">{t.scoreTitle}</h2>
        <p>{t.scoreText}</p>
        <p>{t.sourceLimits}</p>
        <p>
          <strong>{t.scoreWarnStrong}</strong>
          {t.scoreWarn}
        </p>

        <h2 id="limits" className="scroll-mt-20">{t.notTitle}</h2>
        <ul>
          {t.not.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>

        <h2 id="privacy" className="scroll-mt-20">{t.privacyTitle}</h2>
        <p>
          {t.privacyText} <Link href={href("/privacy", lang)}>{t.privacyLink}</Link>.
        </p>
      </div>
    </Prose>
  );
}

/** The OFAC row names the live count and publication date, so the table is read at request time. */
async function SourcesTable({ lang }: { lang: Lang }) {
  await connection();
  const t = getDict(lang).about;
  const ofac = await currentOfac("tron");
  const published = fmtDate(ofac.publishDate ? Date.parse(ofac.publishDate) : undefined, lang, "long");
  return (
    <DataTable
      caption={t.sourcesTitle}
      rows={[...t.rows]}
      rowKey={(row) => row.src}
      empty={null}
      columns={[
        { key: "src", header: t.th[0], primary: true, render: (row) => <><span className="font-semibold">{row.src}</span><span className="text-ink-soft">{row.srcNote}</span></> },
        { key: "gives", header: t.th[1], render: (row) => row.gives },
        { key: "update", header: t.th[2], render: (row) => row.update(ofac.count, published) },
      ]}
    />
  );
}
