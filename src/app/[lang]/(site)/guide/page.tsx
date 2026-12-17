import type { Metadata } from "next";
import Link from "next/link";
import { Prose } from "@/components/Prose";
import { fmtDate, href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { GUIDE_INDEX, getGuides } from "@/lib/guides";

export async function generateMetadata({ params }: PageProps<"/[lang]/guide">): Promise<Metadata> {
  const lang = await langFrom(params);
  const t = GUIDE_INDEX[lang];
  return {
    title: t.metaTitle,
    description: t.description,
    alternates: { canonical: href("/guide", lang), languages: { ru: "/ru/guide", en: "/en/guide", "x-default": "/en/guide" } },
  };
}

export default async function GuideIndexPage({ params }: PageProps<"/[lang]/guide">) {
  const lang = await langFrom(params);
  const t = GUIDE_INDEX[lang];
  const guides = getGuides(lang);
  return (
    <Prose title={t.title} lede={t.lede} framed={false}>
      <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4">
        {guides.map((g) => (
          <li key={g.slug}>
            <Link href={href(`/guide/${g.slug}`, lang)}
              className="group grid h-full content-start gap-2 rounded-card border border-rule bg-surface p-5 shadow-card transition-colors duration-150 hover:border-ink sm:px-6">
              <h2 className="text-lg leading-snug font-extrabold tracking-tight text-balance text-ink group-hover:underline">{g.title}</h2>
              <p className="text-ink-soft text-pretty">{g.description}</p>
              <p className="type-meta mt-1 text-ink-soft">{t.updated} {fmtDate(Date.parse(g.updated), lang, "long")}</p>
            </Link>
          </li>
        ))}
      </ul>
    </Prose>
  );
}
