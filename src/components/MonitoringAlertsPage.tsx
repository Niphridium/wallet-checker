"use client";

import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { AlertEmailSettings } from "./AlertEmailSettings";
import { MonitorAlerts } from "@/components/MonitorAlerts";
import { href, type Lang } from "@/lib/i18n";
import { alertQueuePath, type AlertStatus } from "@/lib/monitor/model";
import { browserStorage } from "@/lib/storage/browser";

export function MonitoringAlertsPage({ url, publicKey, lang, monitor, alert, initialStatus }: {
  url: string;
  publicKey: string;
  lang: Lang;
  monitor?: string;
  alert?: string;
  initialStatus?: AlertStatus;
}) {
  const db = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null>();
  useEffect(() => {
    const { data } = db.auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, [db]);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const query = new URLSearchParams({ next: href(alertQueuePath(alert, monitor, initialStatus), lang) });
    return <a className="text-brand underline" href={`${href("/account", lang)}?${query}`}>{ru ? "Войти через кабинет" : "Sign in through your account"}</a>;
  }
  return <>
    <AlertEmailSettings key={session.user.id} lang={lang} token={session.access_token} />
    <MonitorAlerts key={JSON.stringify([session.user.id, monitor, alert, initialStatus])} lang={lang} token={session.access_token} monitor={monitor} alert={alert} initialStatus={initialStatus} />
  </>;
}
