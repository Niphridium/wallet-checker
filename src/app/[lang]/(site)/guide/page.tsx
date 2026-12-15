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
    <Prose title={t.title} lede={t.lede}>
      <ul className="not-prose grid gap-5">
        {guides.map((g) => (
          <li key={g.slug} className="rounded-2xl border border-rule p-6">
            <h2 className="text-xl font-semibold tracking-tight text-balance">
              <Link href={href(`/guide/${g.slug}`, lang)} className="transition-colors hover:text-brand">{g.title}</Link>
            </h2>
            <p className="mt-2 text-ink-soft">{g.description}</p>
            <p className="mt-3 text-sm text-ink-soft">{t.updated} {fmtDate(Date.parse(g.updated), lang, "long")}</p>
          </li>
        ))}
      </ul>
    </Prose>
  );
}
