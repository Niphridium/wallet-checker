import type { Metadata } from "next";
import Link from "next/link";
import { Contact, LegalSections } from "@/components/LegalSections";
import { Prose } from "@/components/Prose";
import { communityRules } from "@/lib/community/rules";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { SITE } from "@/lib/site/config";

export async function generateMetadata({ params }: PageProps<"/[lang]/community">): Promise<Metadata> {
  const t = communityRules(await langFrom(params));
  return { title: t.title, description: t.lede };
}

export default async function CommunityPage({ params }: PageProps<"/[lang]/community">) {
  const lang = await langFrom(params);
  const t = communityRules(lang);
  const ru = lang === "ru";
  return (
    <Prose title={t.title} lede={t.lede}>
      <LegalSections sections={t.sections} />
      <Contact email={SITE.contactEmail} withText={ru ? "Споры и требования об удалении:" : "Disputes and takedown requests:"} noneText={ru ? "Контактный адрес появится позже." : "A contact address will be added soon."} />
      <p><Link href={href("/community/new", lang)}>{ru ? "Сообщить об адресе →" : "Report an address →"}</Link></p>
    </Prose>
  );
}
