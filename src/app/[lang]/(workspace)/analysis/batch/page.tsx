import { Suspense } from "react";
import { z } from "zod";
import { BatchChecks } from "@/components/BatchChecks";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { langFrom } from "@/lib/i18n/params";
import { href, type Lang } from "@/lib/i18n";

type SearchParams = Promise<{ batch?: string | string[] }>;

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "check"), await langFrom(params)) };
}

export default async function BatchPage({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: SearchParams }) {
  const lang = await langFrom(params);
  return <Suspense><BatchContent lang={lang} searchParams={searchParams} /></Suspense>;
}

/** «Несколько адресов» from the check field or a CSV file; a batch opened from the list goes back to the list. */
async function BatchContent({ lang, searchParams }: { lang: Lang; searchParams: SearchParams }) {
  const id = z.uuid().safeParse((await searchParams).batch).data;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const ru = lang === "ru";
  return <>
    <PageHeader title={ru ? "Несколько адресов" : "Several addresses"}
      back={id ? { href: href("/analysis/batch", lang), label: ru ? "Все пакеты" : "All batches" }
        : { href: href("/analysis/wallet", lang), label: navItem(graphNav, "check").label[lang] }}
      purpose={ru ? "Список адресов по OFAC SDN и данным блокчейна; для TRON — ещё блокировка USDT."
        : "Check a list of addresses against OFAC SDN and blockchain data, plus USDT freeze status for TRON."} />
    {url && publicKey ? <BatchChecks lang={lang} url={url} publicKey={publicKey} id={id} /> : <StorageNotice lang={lang} />}
  </>;
}
