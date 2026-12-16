import type { Metadata } from "next";
import { Suspense } from "react";
import { WorkspaceSearch } from "@/components/WorkspaceSearch";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { workspaceSearchModes } from "@/lib/analysis/workspace-search";
import { langFrom } from "@/lib/i18n/params";
import type { Lang } from "@/lib/i18n";

type SearchParams = Promise<{ q?: string | string[]; mode?: string | string[]; page?: string | string[] }>;

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: (await langFrom(params)) === "ru" ? "Поиск" : "Search" };
}

export default async function SearchPage({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: SearchParams }) {
  const lang = await langFrom(params);
  return <>
    <PageHeader title={lang === "ru" ? "Поиск" : "Search"}
      purpose={lang === "ru" ? "Адрес, хеш транзакции или название кейса по всему рабочему месту." : "Find an address, transaction hash or case name across the workspace."} />
    <Suspense><SearchContent lang={lang} searchParams={searchParams} /></Suspense>
  </>;
}

async function SearchContent({ lang, searchParams }: { lang: Lang; searchParams: SearchParams }) {
  const { q, mode, page } = await searchParams;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const query = typeof q === "string" ? q.trim().slice(0, 100) : "";
  const selection = workspaceSearchModes.find(value => value === mode) ?? "auto";
  const validPage = typeof page === "string" && /^\d{1,4}$/.test(page) ? Math.min(1000, Number(page)) : 0;
  return url && publicKey ? <WorkspaceSearch key={`${query}:${selection}:${validPage}`} lang={lang} url={url} publicKey={publicKey}
    initial={{ query, mode: selection, page: validPage }} /> : <StorageNotice lang={lang} />;
}
