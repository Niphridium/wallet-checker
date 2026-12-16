import { Suspense } from "react";
import { z } from "zod";
import { BatchChecks } from "@/components/BatchChecks";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { langFrom } from "@/lib/i18n/params";
import type { Lang } from "@/lib/i18n";

type SearchParams = Promise<{ batch?: string | string[] }>;

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "check"), await langFrom(params), "batch") };
}

export default async function BatchPage({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: SearchParams }) {
  const lang = await langFrom(params);
  return <>
    <PageHeader title={lang === "ru" ? "Проверить" : "Check"} tabs={<WorkspaceTabs lang={lang} item={navItem(graphNav, "check")} current="batch" />} purpose={lang === "ru"
      ? "Список адресов по OFAC SDN и данным блокчейна; для TRON — ещё блокировка USDT."
      : "Check a list of addresses against OFAC SDN and blockchain data, plus USDT freeze status for TRON."} />
    <Suspense><BatchContent lang={lang} searchParams={searchParams} /></Suspense>
  </>;
}

async function BatchContent({ lang, searchParams }: { lang: Lang; searchParams: SearchParams }) {
  const { batch } = await searchParams;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <BatchChecks lang={lang} url={url} publicKey={publicKey} id={z.uuid().safeParse(batch).data} />
    : <StorageNotice lang={lang} />;
}
