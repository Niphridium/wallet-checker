import type { Metadata } from "next";
import { Contact, LegalSections } from "@/components/LegalSections";
import { Prose } from "@/components/Prose";
import { getDict } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { SITE } from "@/lib/site/config";

export async function generateMetadata({ params }: PageProps<"/[lang]/terms">): Promise<Metadata> {
  return { title: getDict(await langFrom(params)).terms.metaTitle };
}

export default async function TermsPage({ params }: PageProps<"/[lang]/terms">) {
  const d = getDict(await langFrom(params));
  const t = d.terms;
  return (
    <Prose title={t.title} updated={`${t.updated} ${d.site.legalUpdated}`}>
      <p>{t.intro(d.site.name)}</p>
      <LegalSections sections={t.sections} />
      <h2>{t.contactTitle}</h2>
      <Contact email={SITE.contactEmail} withText={t.contactWith} noneText={t.contactNone} />
    </Prose>
  );
}
