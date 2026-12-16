import { MonitoringAlertsPage } from "@/components/MonitoringAlertsPage";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice, WorkspaceTabs } from "@/components/WorkspacePage";
import { graphNav } from "@/programs/graph/nav";
import { navItem, navTitle } from "@/shared/nav";
import type { Metadata } from "next";
import { langFrom } from "@/lib/i18n/params";
import { ALERT_STATUSES } from "@/lib/monitor/model";

export const instant = false;

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(graphNav, "radar"), await langFrom(params), "signals") };
}

export default async function AlertsPage({ params, searchParams }: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [lang, query] = await Promise.all([langFrom(params), searchParams]);
  const ru = lang === "ru";
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const monitor = typeof query.monitor === "string" ? query.monitor : undefined;
  const alert = typeof query.alert === "string" ? query.alert : undefined;
  const initialStatus = ALERT_STATUSES.find(status => status === query.status);
  return <>
    <PageHeader title={ru ? "Радар" : "Radar"} tabs={<WorkspaceTabs lang={lang} item={navItem(graphNav, "radar")} current="signals" />}
      purpose={ru ? "Изменения риска у адресов под наблюдением: возьмите сигнал в работу или закройте его." : "Risk changes on watched addresses: take a signal into review or close it."} />
    {url && publicKey
      ? <MonitoringAlertsPage url={url} publicKey={publicKey} lang={lang} monitor={monitor} alert={alert} initialStatus={initialStatus} />
      : <StorageNotice lang={lang} />}
  </>;
}
