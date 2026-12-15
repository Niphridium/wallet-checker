"use client";

import { useEffect, useState } from "react";
import { digestText } from "@/lib/monitor/digest-text";
import { fmtDateTime, type Lang } from "@/lib/i18n";

type Preferences = { available: boolean; verified: boolean; subscription?: {
  generation: string; matches: boolean; locale: Lang; accepted: string | null; failed: boolean;
} };

const endpoint = "/api/integrations/alert-email";
export function AlertEmailSettings({ token, lang }: { token: string; lang: Lang }) {
  const [settings, setSettings] = useState<Preferences>();
  const [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const ru = lang === "ru";
  const sub = settings?.subscription;
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { headers: { Authorization: "Bearer " + token }, signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const prefs = await response.json();
        if (!controller.signal.aborted) { setSettings(prefs); setFailed(false); }
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [token,revision]);

  async function change() {
    setSaving(true);
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { Authorization: "Bearer " + token,
        "Content-Type": "application/json" }, body: JSON.stringify(sub
          ? { action:"disable", generation:sub.generation }
          : { action:"enable", confirm:true, locale:lang }) });
      if (!response.ok) throw new Error();
      setSettings(undefined);
      setRevision(n => n+1);
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }
  const preview = digestText(ru, 3);
  return <details id="alert-email" className="rounded-xl border border-rule bg-surface px-4 py-3 text-sm">
    <summary className="cursor-pointer font-semibold">{ru ? "Алерты по почте" : "Email alerts"} · {failed ? (ru ? "Ошибка" : "Error")
      : !settings ? "…" : !settings.available ? (ru ? "Отправка недоступна" : "Sending unavailable")
      : sub && sub.matches ? (ru ? "Включены" : "On") : (ru ? "Выключены" : "Off")}</summary>
    <div className="mt-3 space-y-3">
      <p>{ru ? "Раз в день на подтверждённую почту аккаунта приходит число новых алертов с момента подписки или последней сводки. Если новых алертов нет, письма не будет."
        : "A daily email to your verified account address counts new alerts since signup or the last digest. No new alerts means no email."}</p>
      {failed ? <button className="text-brand underline" onClick={() => setRevision(n => n+1)}>{ru ? "Обновить настройки" : "Reload settings"}</button>
        : settings && <>
          {!settings.available && <p className="text-ink-soft">{ru ? "Почтовый сервис пока не подключён. Алерты доступны в кабинете." : "Email delivery is not configured yet. Alerts are available here."}</p>}
          {sub && !sub.matches && <p>{ru ? "Почта изменилась. Отключите подписку и оформите её заново." : "Your email changed. Turn off the subscription and subscribe again."}</p>}
          {settings.available && !settings.verified && <p>{ru ? "Подтвердите почту аккаунта." : "Verify your account email."}</p>}
          {sub?.accepted && <p>{ru ? "Принято почтовым сервисом" : "Accepted by email provider"} · {fmtDateTime(sub.accepted,lang)}</p>}
          {sub?.failed && <p>{ru ? "Отправку подтвердить не удалось. Повторим при следующем запуске." : "Sending was not confirmed. We will retry on the next run."}</p>}
          {(sub || (settings.available && settings.verified)) && <button disabled={saving} className="rounded-lg border border-rule px-3 py-2 hover:border-brand disabled:opacity-50" onClick={change}>
            {sub ? (ru ? "Отключить письма" : "Turn off emails") : (ru ? "Подписаться на ежедневную сводку" : "Subscribe to daily emails")}
          </button>}
        </>}
      <details><summary className="cursor-pointer text-brand">{ru ? "Пример письма" : "Sample email"}</summary>
        <div className="mt-2 rounded-lg bg-paper p-3"><strong>{preview.subject}</strong><p className="mt-2 whitespace-pre-wrap break-words">{preview.text}</p></div>
      </details>
    </div>
  </details>;
}
