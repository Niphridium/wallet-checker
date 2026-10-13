import type { Metadata } from "next";
import { Contact, LegalSections } from "@/components/LegalSections";
import { Prose } from "@/components/Prose";
import { getDict } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { SITE } from "@/lib/site/config";

export async function generateMetadata({ params }: PageProps<"/[lang]/privacy">): Promise<Metadata> {
  return { title: getDict(await langFrom(params)).privacy.metaTitle };
}

export default async function PrivacyPage({ params }: PageProps<"/[lang]/privacy">) {
  const d = getDict(await langFrom(params));
  const t = d.privacy;
  return (
    <Prose title={t.title} updated={`${d.terms.updated} ${d.site.legalUpdated}`}>
      <p>{t.intro(d.site.name)}</p>
      <LegalSections sections={t.sections} />
      <h2>{t.contactTitle}</h2>
      <Contact email={SITE.contactEmail} withText={t.contactWith} noneText={t.contactNone} />
    </Prose>
  );
}
