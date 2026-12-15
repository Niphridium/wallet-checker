import { MonitoringAlertsPage } from "@/components/MonitoringAlertsPage";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { ALERT_STATUSES } from "@/lib/monitor/model";

export const instant = false;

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
  return <main className="mx-auto w-full max-w-6xl flex-1 space-y-5 px-5 py-10 sm:px-7">
    <nav aria-label={ru ? "Мониторинг" : "Monitoring"} className="flex flex-wrap gap-4 text-sm">
      <a className="text-brand underline" href={href("/radar", lang)}>{ru ? "Радар кошельков" : "Wallet radar"}</a>
    </nav>
    <h1 className="text-3xl font-semibold">{ru ? "Алерты" : "Alerts"}</h1>
    {url && publicKey
      ? <MonitoringAlertsPage url={url} publicKey={publicKey} lang={lang} monitor={monitor} alert={alert} initialStatus={initialStatus} />
      : <p>{ru ? "База ещё не подключена." : "Storage is not connected yet."}</p>}
  </main>;
}
