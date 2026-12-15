"use client";

import { useEffect, useState } from "react";
import { fmtDateTime, type Lang } from "@/lib/i18n";
import { ALERT_LABELS, type AlertStatusChange, type MonitorAlert } from "@/lib/monitor/model";

const button = "rounded-md border border-rule px-2.5 py-1.5 text-sm enabled:hover:border-brand disabled:opacity-50";

export function AlertStatusHistory({ item, token, lang }: { item: MonitorAlert; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; history: AlertStatusChange[]; more: boolean }>();
  const [error, setError] = useState("");
  const { id, created_at, status_revision } = item;
  const key = `${id}:${status_revision}:${page}:${retry}`;
  const current = loaded?.key === key ? loaded : undefined;

  useEffect(() => {
    if (!open || current) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ history: id, page: String(page) });
    void fetch(`/api/monitor-alerts?${params}`, {
      cache: "no-store", signal: controller.signal, headers: { Authorization: `Bearer ${token}` },
    }).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!controller.signal.aborted) setLoaded({ ...data, key });
    }).catch(() => {
      if (!controller.signal.aborted) setError(key);
    });
    return () => controller.abort();
  }, [open, id, page, key, token, current]);

  return <details className="rounded-lg border border-rule px-3 py-2 text-sm" onToggle={event => {
    setOpen(event.currentTarget.open);
  }}>
    <summary className="cursor-pointer font-medium">{ru ? "История статусов" : "Status history"}</summary>
    {open && <div className="mt-2 space-y-2">
      <p className="text-ink-soft">{ru ? "Алерт создан" : "Alert created"} · {fmtDateTime(created_at, lang)} UTC</p>
      {error === key ? <div className="flex flex-wrap items-center gap-2">
        <p role="status" className="text-warn">{ru ? "Не удалось загрузить историю." : "Could not load status history."}</p>
        <button type="button" className={button} onClick={() => setRetry(value => value + 1)}>{ru ? "Повторить" : "Retry"}</button>
      </div> : !current ? <p role="status" className="text-ink-soft">{ru ? "Загружаем историю…" : "Loading status history…"}</p>
        : current.history.length ? <ol className="divide-y divide-rule">
          {current.history.map(change => <li key={change.revision} className="py-2">
            <p>{ALERT_LABELS[change.previous_status][lang]} → {ALERT_LABELS[change.status][lang]}</p>
            <p className="text-xs text-ink-soft">{fmtDateTime(change.changed_at, lang, true)} UTC</p>
            {change.reason && <p className="mt-1 whitespace-pre-wrap break-words">{change.reason}</p>}
          </li>)}
        </ol> : <p className="text-ink-soft">{ru ? "Записей о смене статуса пока нет." : "No status changes have been recorded yet."}</p>}
      {(page > 0 || current?.more) && <div className="flex gap-2">
        <button type="button" className={button} disabled={!page || !current} onClick={() => setPage(page - 1)}>{ru ? "Назад" : "Previous"}</button>
        <button type="button" className={button} disabled={!current?.more} onClick={() => setPage(page + 1)}>{ru ? "Дальше" : "Next"}</button>
      </div>}
    </div>}
  </details>;
}
