import type { Metadata } from "next";
import { CommunityReportForm } from "@/components/CommunityReportForm";
import { communityDict } from "@/lib/community/i18n";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[lang]/community/new">): Promise<Metadata> {
  return { title: communityDict(await langFrom(params)).form.title, robots: { index: false } };
}

export default async function NewCommunityReport(props: PageProps<"/[lang]/community/new">) {
  const lang = await langFrom(props.params);
  const t = communityDict(lang).form;
  const { address } = await props.searchParams;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-7">
      <h1 className="text-3xl font-semibold tracking-tight">{t.title}</h1>
      <p className="mt-3 mb-8 max-w-[70ch] text-ink-soft">{t.lede}</p>
      {url && key ? (
        <CommunityReportForm url={url} publicKey={key} lang={lang} initialAddress={typeof address === "string" ? address.slice(0, 40) : ""} />
      ) : (
        <p>{lang === "ru" ? "База ещё не подключена." : "Storage is not connected yet."}</p>
      )}
    </main>
  );
}
