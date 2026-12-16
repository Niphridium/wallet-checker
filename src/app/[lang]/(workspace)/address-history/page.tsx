import { Suspense } from "react";
import { AddressHistory } from "@/components/AddressHistory";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { langFrom } from "@/lib/i18n/params";

export const instant = false;

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "reports"), await langFrom(params), "mentions") };
}

export default async function AddressHistoryPage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return <>
    <PageHeader title={lang === "ru" ? "Отчёты" : "Reports"} tabs={<WorkspaceTabs lang={lang} item={navItem(graphNav, "reports")} current="mentions" />}
      purpose={lang === "ru" ? "Где адрес уже встречался: в отчётах, кейсах, графах, сигналах и списках." : "Where an address already appears: reports, cases, graphs, signals and lists."} />
    {url && publicKey
      ? <Suspense><AddressHistory url={url} publicKey={publicKey} lang={lang} /></Suspense>
      : <StorageNotice lang={lang} />}
  </>;
}
