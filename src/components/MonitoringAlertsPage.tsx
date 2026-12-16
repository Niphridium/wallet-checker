"use client";

import { MonitorAlerts } from "@/components/MonitorAlerts";
import { href, type Lang } from "@/lib/i18n";
import { alertQueuePath, type AlertStatus } from "@/lib/monitor/model";
import { useBrowserSession } from "@/lib/storage/use-session";

export function MonitoringAlertsPage({ url, publicKey, lang, monitor, alert, initialStatus }: {
  url: string;
  publicKey: string;
  lang: Lang;
  monitor?: string;
  alert?: string;
  initialStatus?: AlertStatus;
}) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const query = new URLSearchParams({ next: href(alertQueuePath(alert, monitor, initialStatus), lang) });
    return <a className="text-brand underline" href={`${href("/account", lang)}?${query}`}>{ru ? "Войти через кабинет" : "Sign in through your account"}</a>;
  }
  return <MonitorAlerts key={JSON.stringify([session.user.id, monitor, alert, initialStatus])} lang={lang} token={session.access_token} monitor={monitor} alert={alert} initialStatus={initialStatus} />;
}
