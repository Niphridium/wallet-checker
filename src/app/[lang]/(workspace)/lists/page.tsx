import { z } from "zod";
import { Suspense } from "react";
import { PersonalListsPanel } from "@/components/PersonalListsPanel";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { validateAddress } from "@/lib/chains/address";
import type { Lang } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";

type SearchParams = Promise<{ entry?: string | string[]; address?: string | string[] }>;

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "lists"), await langFrom(params), "lists") };
}

export default async function ListsPage({ params, searchParams }: {
  params: Promise<{ lang: string }>;
  searchParams: SearchParams;
}) {
  const lang = await langFrom(params);
  return <>
    <PageHeader title={navItem(graphNav, "lists").label[lang]} tabs={<WorkspaceTabs lang={lang} item={navItem(graphNav, "lists")} current="lists" />}
      purpose={lang === "ru" ? "Ваши адреса с метками. Их видите только вы; они попадают в ваши отчёты и не меняют публичный балл."
        : "Your own labelled addresses. Only you see them; they go into your reports and do not change the public score."} />
    <Suspense><ListsContent lang={lang} searchParams={searchParams} /></Suspense>
  </>;
}

async function ListsContent({ lang, searchParams }: { lang: Lang; searchParams: SearchParams }) {
  const query = await searchParams;
  const entry = z.uuid().safeParse(query.entry).data;
  const wallet = !entry && typeof query.address === "string" && query.address.length <= 100 ? await validateAddress(query.address) : undefined;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <PersonalListsPanel url={url} publicKey={publicKey} lang={lang} entryId={entry} initialAddress={wallet?.ok ? wallet.address : undefined} />
    : <StorageNotice lang={lang} />;
}
