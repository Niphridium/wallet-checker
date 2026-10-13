import type { Metadata } from "next";
import { LegalSections } from "@/components/LegalSections";
import { Prose } from "@/components/Prose";
import { getDict } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { SITE } from "@/lib/site/config";

export async function generateMetadata({ params }: PageProps<"/[lang]/project">): Promise<Metadata> {
  const d = getDict(await langFrom(params));
  return { title: d.project.metaTitle, description: d.project.metaDescription };
}

/** «О проекте» — страница для портфолио: зачем, как устроено, ключевые решения, автор и данные. */
export default async function ProjectPage({ params }: PageProps<"/[lang]/project">) {
  const t = getDict(await langFrom(params)).project;
  const links = [
    SITE.authorLinkedin && { href: SITE.authorLinkedin, label: t.linkedin },
    SITE.githubRepo && { href: SITE.githubRepo, label: t.github },
  ].filter((x): x is { href: string; label: string } => Boolean(x));

  return (
    <Prose title={t.title} lede={t.lede}>
      <LegalSections sections={t.sections} />

      {(SITE.authorName || links.length > 0) && (
        <>
          <h2>{t.builtBy}</h2>
          <p>
            {SITE.authorName}
            {links.map((l, i) => (
              <span key={l.href}>
                {SITE.authorName || i > 0 ? " · " : ""}
                <a href={l.href} target="_blank" rel="noreferrer">
                  {l.label}
                </a>
              </span>
            ))}
          </p>
        </>
      )}

      <h2>{t.creditsTitle}</h2>
      <ul>
        {t.credits.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </Prose>
  );
}
