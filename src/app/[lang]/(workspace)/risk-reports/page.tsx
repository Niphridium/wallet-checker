import { Suspense } from "react";
import { z } from "zod";
import { SavedRiskReports } from "@/components/SavedRiskReports";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { langFrom } from "@/lib/i18n/params";
import type { Lang } from "@/lib/i18n";
import type { Chain } from "@/lib/risk/types";
import { normalizeTransactionHash } from "@/lib/transactions/model";

type SearchParams = Promise<{ chain?: string | string[]; tx?: string | string[]; report?: string | string[] }>;

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "reports"), await langFrom(params), "saved") };
}

export default async function RiskReportsPage({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: SearchParams }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <>
    <PageHeader title={lang === "ru" ? "Отчёты" : "Reports"} tabs={<WorkspaceTabs lang={lang} item={navItem(graphNav, "reports")} current="saved" />}
      purpose={lang === "ru" ? "Поиск по вашим сохранённым отчётам и транзакциям внутри них." : "Search your saved reports and the transactions they contain."} />
    {url && publicKey
      ? <Suspense><ReportSearchPage url={url} publicKey={publicKey} lang={lang} searchParams={searchParams} /></Suspense>
      : <StorageNotice lang={lang} />}
  </>;
}

async function ReportSearchPage({ url, publicKey, lang, searchParams }: {
  url: string; publicKey: string; lang: Lang; searchParams: SearchParams;
}) {
  const { chain, tx, report } = await searchParams;
  const hash = typeof tx === "string" ? normalizeTransactionHash(tx) : null;
  const initial: { chain: Chain; hash: string } | undefined =
    hash && (chain === "tron" || chain === "bitcoin") ? { chain, hash } : undefined;
  return <SavedRiskReports url={url} publicKey={publicKey} lang={lang} initial={initial} reportId={z.uuid().safeParse(report).data} />;
}
