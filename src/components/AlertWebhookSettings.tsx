"use client";

import { alertQueuePath } from "@/lib/monitor/model";
import Link from "next/link";
import { useEffect, useState } from "react";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";

type DeliveryPhase = "pending" | "sending" | "unconfirmed" | "retry" | "delivered" | "failed" | "cancelled";
type Settings = {
  target: string | null;
  subscription: { generation: string; endpoint: string } | null;
  deliveries: {
    event_id: string;
    event_at: string;
    chain: "tron" | "bitcoin";
    phase: DeliveryPhase;
    retry_after: string | null;
    event: { version: number; type: string; id: string; chain: string; occurredAt: string };
    attempts: number;
    http_status: number | null;
  }[];
};

const path = "/api/integrations/alert-webhook";
const button = "min-h-10 rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";
const statuses: Record<DeliveryPhase, Record<Lang, string>> = {
  pending: { ru: "В очереди", en: "Queued" },
  sending: { ru: "Идёт попытка доставки", en: "Delivery in progress" },
  unconfirmed: { ru: "Результат попытки не подтверждён", en: "Attempt outcome unconfirmed" },
  retry: { ru: "Ожидает повтора", en: "Awaiting retry" },
  delivered: { ru: "Доставлено", en: "Delivered" },
  failed: { ru: "Ошибка", en: "Failed" },
  cancelled: { ru: "Отменено", en: "Cancelled" },
};

export function AlertWebhookSettings({ lang, token }: { lang: Lang; token: string }) {
  const ru = lang === "ru";
  const [settings, setSettings] = useState<Settings>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [secret, setSecret] = useState<string>();
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch(path, { cache: "no-store", headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("unavailable");
        const result = await response.json() as Settings;
        if (!controller.signal.aborted) { setSettings(result); setFailed(false); }
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [token, reload]);

  async function change(action: "enable" | "disable") {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(path, {
        method: action === "enable" ? "POST" : "PATCH", cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(action === "enable" ? { confirm: true } : { generation: settings?.subscription?.generation }),
      });
      if (!response.ok) throw new Error("unavailable");
      const result = await response.json();
      if (action === "enable") setSecret(result.secret);
      else {
        setConfirmStop(false);
        setSecret(undefined);
        setMessage(ru ? "Отправка отключена. Ожидающие доставки отменены." : "Delivery disabled. Pending deliveries were cancelled.");
      }
    } catch {
      setMessage(ru ? "Не удалось подтвердить изменение. Проверьте статус подключения." : "Could not confirm the change. Check the connection status.");
    } finally {
      setReload(value => value + 1);
      setBusy(false);
    }
  }

  return <section aria-labelledby="alert-webhook-heading" className="glass space-y-4 rounded-xl p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h2 id="alert-webhook-heading" className="text-lg font-semibold">{ru ? "Доставка алертов" : "Alert delivery"}</h2>
      <Link className="text-sm text-brand underline" href={href("/monitoring/alerts", lang)}>{ru ? "Очередь алертов" : "Alert queue"}</Link>
    </div>
    {failed ? <div className="flex flex-wrap items-center gap-3 text-sm">
      <p role="alert">{ru ? "Не удалось загрузить доставку." : "Could not load delivery settings."}</p>
      <button type="button" className={button} onClick={() => setReload(value => value + 1)}>{ru ? "Повторить" : "Retry"}</button>
    </div> : !settings ? <p role="status" className="text-sm">{ru ? "Загружаем настройки…" : "Loading settings…"}</p> : <>
      {settings.subscription ? <div className="space-y-2 text-sm">
        <p>{settings.target === settings.subscription.endpoint
          ? (ru ? "Подключено" : "Connected")
          : (ru ? "Адрес приёмника изменился или недоступен. Отключите старое подключение." : "The receiver changed or is unavailable. Disable the old connection.")}</p>
        <p className="break-all font-mono text-xs text-ink-soft">{settings.subscription.endpoint}</p>
        {confirmStop ? <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy} onClick={() => void change("disable")}>{ru ? "Отключить и отменить отправку из очереди" : "Disable and cancel queued deliveries"}</button>
          <button type="button" className={button} disabled={busy} onClick={() => setConfirmStop(false)}>{ru ? "Назад" : "Back"}</button>
        </div> : <button type="button" className={button} disabled={busy} onClick={() => setConfirmStop(true)}>{ru ? "Отключить" : "Disable"}</button>}
      </div> : settings.target ? <div className="space-y-2 text-sm">
        <p>{ru ? "На этот адрес будут отправляться ID, сеть и время новых алертов." : "New alert IDs, networks and timestamps will be sent to this receiver."}</p>
        <p className="break-all font-mono text-xs text-ink-soft">{settings.target}</p>
        <button type="button" className={`${button} bg-brand font-semibold text-brand-ink`} disabled={busy || Boolean(secret)} onClick={() => void change("enable")}>
          {ru ? "Подключить доставку" : "Enable delivery"}
        </button>
      </div> : <p className="text-sm text-ink-soft">{ru ? "Для аккаунта пока не настроен адрес приёмника." : "A receiver has yet to be configured for this account."}</p>}
      {secret && <div className="space-y-2 rounded-lg border border-brand p-3 text-sm">
        <label className="block">{ru ? "Скопируйте ключ подписи. Он показывается один раз." : "Copy the signing key. It is shown only once."}
          <input className="mt-1 block min-h-10 w-full rounded-lg border border-rule bg-paper px-3 font-mono" readOnly value={secret}
            autoComplete="off" spellCheck={false} onFocus={event => event.target.select()} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} onClick={() => {
            void navigator.clipboard.writeText(secret).then(
              () => setMessage(ru ? "Ключ скопирован." : "Key copied."),
              () => setMessage(ru ? "Выделите и скопируйте ключ из поля." : "Select and copy the key from the field."),
            );
          }}>{ru ? "Копировать ключ" : "Copy key"}</button>
          <button type="button" className={button} onClick={() => { setSecret(undefined); setMessage(""); }}>{ru ? "Готово" : "Done"}</button>
        </div>
      </div>}
      {(settings.subscription || settings.deliveries.length > 0) && <div className="space-y-2 border-t border-rule pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{ru ? "Последние доставки" : "Recent deliveries"}</h3>
          <button type="button" className={button} onClick={() => setReload(value => value + 1)}>{ru ? "Обновить" : "Refresh"}</button>
        </div>
        <p className="text-sm text-ink-soft">{ru ? "Очередь отправляется ежедневно. Временные ошибки повторяются до трёх попыток." : "The queue runs daily. Temporary failures are retried up to three attempts."}</p>
        {settings.deliveries.length === 0 ? <p className="text-sm text-ink-soft">{ru ? "Новых алертов для доставки пока нет." : "There are no new alerts to deliver."}</p>
          : <ul className="divide-y divide-rule">
            {settings.deliveries.map(delivery => <li key={delivery.event_id} className="space-y-2 py-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link className="font-medium text-brand underline" href={href(alertQueuePath(delivery.event_id), lang)}>
                  {ru ? "Открыть алерт" : "Open alert"} · {delivery.chain === "tron" ? "TRON" : "BTC"}
                </Link>
                <span>{statuses[delivery.phase][lang]}</span>
              </div>
              <p className="text-xs text-ink-soft">{ru ? "Алерт создан" : "Alert created"} · {fmtDateTime(delivery.event_at, lang)} UTC</p>
              <p>{ru ? "Попытки" : "Attempts"} · {delivery.attempts}/3
                {delivery.http_status !== null && ` · ${ru ? "Последний ответ" : "Last response"} HTTP ${delivery.http_status}`}
              </p>
              {delivery.phase === "failed" && <p>{ru ? "Автоматические попытки завершены." : "Automatic attempts have ended."}</p>}
              {delivery.retry_after && <p>{ru ? "Повтор возможен с" : "Eligible for retry from"} {fmtDateTime(delivery.retry_after, lang, true)} UTC</p>}
              <details>
                <summary className="cursor-pointer text-brand">{ru ? "Содержимое уведомления" : "Notification payload"}</summary>
                <pre className="mt-2 whitespace-pre-wrap break-all rounded-lg bg-paper p-3 text-xs">{JSON.stringify(delivery.event, null, 2)}</pre>
              </details>
            </li>)}
          </ul>}
      </div>}
    </>}
    {message && <p className="text-sm" role="status">{message}</p>}
  </section>;
}
