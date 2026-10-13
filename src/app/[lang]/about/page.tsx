import type { Metadata } from "next";
import Link from "next/link";
import { Prose } from "@/components/Prose";
import { fmtDate, getDict, href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { currentOfac } from "@/lib/ofac/runtime";
import { Suspense } from "react";
import { connection } from "next/server";

export async function generateMetadata({ params }: PageProps<"/[lang]/about">): Promise<Metadata> {
  const d = getDict(await langFrom(params));
  return { title: d.about.metaTitle, description: d.about.metaDescription };
}

export default async function AboutPage({ params }: PageProps<"/[lang]/about">) {
  const lang = await langFrom(params);
  const t = getDict(lang).about;

  return (
    <Prose title={t.title} lede={t.lede}>
      <h2>{t.sourcesTitle}</h2>
      <p>{t.sourcesLede}</p>
      <table>
        <thead>
          <tr>
            {t.th.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <Suspense fallback={null}><SourceRows lang={lang} /></Suspense>
        </tbody>
      </table>

      <h2>{t.checksTitle}</h2>
      <ol>
        {t.checks.map(([strong, rest]) => (
          <li key={strong}>
            <strong>{strong}</strong>
            {rest}
          </li>
        ))}
      </ol>

      <h2>{t.scoreTitle}</h2>
      <p>{t.scoreText}</p>
      <p>{t.sourceLimits}</p>
      <p>
        <strong>{t.scoreWarnStrong}</strong>
        {t.scoreWarn}
      </p>

      <h2>{t.notTitle}</h2>
      <ul>
        {t.not.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>

      <h2>{t.privacyTitle}</h2>
      <p>
        {t.privacyText} <Link href={href("/privacy", lang)}>{t.privacyLink}</Link>.
      </p>
    </Prose>
  );
}

async function SourceRows({lang}: {lang: "ru" | "en"}) {
  await connection();
  const ofac = await currentOfac("tron");
  const published = fmtDate(ofac.publishDate ? Date.parse(ofac.publishDate) : undefined, lang, "long");
  return getDict(lang).about.rows.map(r => <tr key={r.src}><td><strong>{r.src}</strong>{r.srcNote}</td><td>{r.gives}</td><td>{r.update(ofac.count, published)}</td></tr>);
}
