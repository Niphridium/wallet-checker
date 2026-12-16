import type { Metadata } from "next";
import { Contact, LegalSections } from "@/components/LegalSections";
import { Prose } from "@/components/Prose";
import { getDict } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { BRAND, SITE } from "@/lib/site/config";

export async function generateMetadata({ params }: PageProps<"/[lang]/terms">): Promise<Metadata> {
  return { title: getDict(await langFrom(params)).terms.metaTitle };
}

export default async function TermsPage({ params }: PageProps<"/[lang]/terms">) {
  const lang = await langFrom(params);
  const d = getDict(lang);
  const t = d.terms;
  return (
    <Prose title={t.title} updated={`${t.updated} ${d.site.legalUpdated}`}>
      <div className="prose-wc">
        <p>{t.intro(BRAND.name[lang])}</p>
        <LegalSections sections={t.sections} />
        <h2>{t.contactTitle}</h2>
        <Contact email={SITE.contactEmail} withText={t.contactWith} noneText={t.contactNone} />
      </div>
    </Prose>
  );
}
