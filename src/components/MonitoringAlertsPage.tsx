"use client";

import { MonitorAlerts } from "@/components/MonitorAlerts";
import type { Lang } from "@/lib/i18n";
import { alertQueuePath, type AlertStatus } from "@/lib/monitor/model";
import { useBrowserSession } from "@/lib/storage/use-session";
import { SignInPrompt } from "@/components/ui/EmptyState";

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
    return <SignInPrompt lang={lang} next={alertQueuePath(alert, monitor, initialStatus)} what={ru ? "Сигналы" : "Signals"} />;
  }
  return <MonitorAlerts key={JSON.stringify([session.user.id, monitor, alert, initialStatus])} lang={lang} token={session.access_token} monitor={monitor} alert={alert} initialStatus={initialStatus} />;
}
