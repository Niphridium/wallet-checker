import { connection } from "next/server";
import { Suspense } from "react";
import { AnalysisHistory } from "@/components/AnalysisHistory";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { langFrom } from "@/lib/i18n/params";
import type { Lang } from "@/lib/i18n";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "reports"), await langFrom(params), "history") };
}

export default async function HistoryPage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  return <>
    <PageHeader title={lang === "ru" ? "Отчёты" : "Reports"} tabs={<WorkspaceTabs lang={lang} item={navItem(graphNav, "reports")} current="history" />}
      purpose={lang === "ru" ? "Ваши прошлые проверки: кошельки, транзакции и списки адресов." : "Your past checks: wallets, transactions and address lists."} />
    <Suspense><HistoryContent lang={lang} /></Suspense>
  </>;
}

async function HistoryContent({ lang }: { lang: Lang }) {
  await connection();
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <AnalysisHistory lang={lang} url={url} publicKey={publicKey} />
    : <StorageNotice lang={lang} />;
}
