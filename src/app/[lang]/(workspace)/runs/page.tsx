import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import type { Lang } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { relayNav } from "@/programs/relay/nav";
import { RunsPage } from "@/programs/relay/runs/RunsPage";
import { navItem, navTitle } from "@/shared/nav";

type SearchParams = Promise<{ report?: string | string[] }>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(relayNav, "flows"), await langFrom(params), "runs") };
}

export default async function Runs({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: SearchParams }) {
  const lang = await langFrom(params);
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const header = <PageHeader title={lang === "ru" ? "Запуски" : "Runs"} tabs={<WorkspaceTabs lang={lang} item={navItem(relayNav, "flows")} current="runs" />} />;
  return url && publicKey ? <Suspense fallback={header}><RunsContent lang={lang} url={url} publicKey={publicKey} searchParams={searchParams} /></Suspense>
    : <>{header}<StorageNotice lang={lang} /></>;
}

/** `report`: the saved report a scheme starts on («Запустить политику» on the page of reports); anything else is ignored. */
async function RunsContent({ lang, url, publicKey, searchParams }: { lang: Lang; url: string; publicKey: string; searchParams: SearchParams }) {
  const { report } = await searchParams;
  return <RunsPage lang={lang} url={url} publicKey={publicKey} report={typeof report === "string" && UUID.test(report) ? report : undefined} />;
}
