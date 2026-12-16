import type { Metadata } from "next";
import { LegalSections } from "@/components/LegalSections";
import { Prose } from "@/components/Prose";
import { getDict } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { BRAND, SITE } from "@/lib/site/config";

export async function generateMetadata({ params }: PageProps<"/[lang]/project">): Promise<Metadata> {
  const lang = await langFrom(params);
  const t = getDict(lang).project;
  return { title: t.metaTitle, description: t.metaDescription(BRAND.name[lang]) };
}

/** «О проекте» — страница для портфолио: зачем, как устроено, ключевые решения, автор и данные. */
export default async function ProjectPage({ params }: PageProps<"/[lang]/project">) {
  const lang = await langFrom(params);
  const t = getDict(lang).project;
  const links = [
    SITE.authorLinkedin && { href: SITE.authorLinkedin, label: t.linkedin },
    SITE.githubRepo && { href: SITE.githubRepo, label: t.github },
  ].filter((x): x is { href: string; label: string } => Boolean(x));

  return (
    <Prose title={t.title} lede={t.lede(BRAND.name[lang])}>
      {/* Автор и ссылки — сразу под заголовком (spec 6.4), если заданы. */}
      {(SITE.authorName || links.length > 0) && (
        <p className="-mt-4 mb-8 flex flex-wrap items-center gap-x-5 text-ink-soft">
          {SITE.authorName && <span>{SITE.authorName}</span>}
          {links.map((l) => (
            <a key={l.href} href={l.href} target="_blank" rel="noreferrer" className="link inline-flex min-h-11 items-center gap-1">
              {l.label}<span aria-hidden>↗</span>
            </a>
          ))}
        </p>
      )}
      <div className="prose-wc">
        <LegalSections sections={t.sections} />

        <h2>{t.creditsTitle}</h2>
        <ul>
          {t.credits.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </div>
    </Prose>
  );
}
