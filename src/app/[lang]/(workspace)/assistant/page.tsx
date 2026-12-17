import type { Metadata } from "next";
import { Suspense } from "react";
import { AssistantWorkspace } from "@/components/AssistantWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { caseVersionPath, parseAssistantLocation } from "@/lib/cases/assistant-location";
import { href, type Lang } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** «Помощник» вне меню (открывается из кейса): вкладка браузера названа его собственным словом. */
export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: (await langFrom(params)) === "ru" ? "Помощник" : "Assistant" };
}

export default async function AssistantPage({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: SearchParams }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <>
    <Suspense fallback={<Header lang={lang} />}><CaseHeader lang={lang} searchParams={searchParams} /></Suspense>
    {url && publicKey ? <Suspense><AssistantWorkspace lang={lang} url={url} publicKey={publicKey} /></Suspense>
      : <StorageNotice lang={lang} />}
  </>;
}

function Header({ lang, back }: { lang: Lang; back?: { href: string; label: string } }) {
  const ru = lang === "ru";
  return <PageHeader title={ru ? "Помощник" : "Assistant"} back={back}
    purpose={ru ? "Ответы только по данным кейса." : "Answers drawn only from the case."} />;
}

/** Opened from a case (`?case=&version=`), the page leads back to that version of the case. */
async function CaseHeader({ lang, searchParams }: { lang: Lang; searchParams: SearchParams }) {
  const query = await searchParams;
  const one = (value: string | string[] | undefined) => typeof value === "string" ? value : null;
  const selection = parseAssistantLocation(one(query.case), one(query.version), one(query.thread));
  return <Header lang={lang} back={selection
    ? { href: href(caseVersionPath(selection.id, selection.version, selection.thread), lang), label: lang === "ru" ? "Кейс" : "Case" } : undefined} />;
}
