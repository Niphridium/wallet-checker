"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertStatusHistory } from "@/components/AlertStatusHistory";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { ALERT_CLOSE_REASON_MAX, ALERT_LABELS, ALERT_STATUSES, type AlertStatus, type MonitorAlert } from "@/lib/monitor/model";
import { caseVersionPath } from "@/lib/cases/assistant-location";
import { graphLibraryFocusQuery } from "@/lib/cases/graph-library";
import { normalizeTransactionHash } from "@/lib/transactions/model";
import { transactionUrl } from "@/lib/risk/evidence";

const button = "rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";

function alertTransferPath(caseId: string, hash: string) {
  // The alert's report is attached when open_wallet_monitor_case creates version 1.
  return caseVersionPath(caseId, 1) + "&" + graphLibraryFocusQuery({ kind: "transaction", value: hash }) + "#case-graph";
}

export function MonitorAlerts({ token, lang, monitor, alert, initialStatus = "new" }: { token: string; lang: Lang; monitor?: string; alert?: string; initialStatus?: AlertStatus }) {
  const ru = lang === "ru";
  const label = (status: AlertStatus) => ALERT_LABELS[status][lang];
  const router = useRouter();
  const [status, setStatus] = useState<AlertStatus>(initialStatus);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; alerts: MonitorAlert[]; more: boolean }>();
  const [errorKey, setErrorKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [updatedAlert, setUpdatedAlert] = useState<string>();
  const [stale, setStale] = useState(false);
  const [closing, setClosing] = useState<{ id: string; reason: string }>();
  const queryKey = `${status}:${page}:${revision}`;
  const current = result?.key === queryKey ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const search = new URLSearchParams({ status, page: String(page) });
    if (monitor) search.set("monitor", monitor);
    if (alert) search.set("alert", alert);
    fetch(`/api/monitor-alerts?${search}`, {
      cache: "no-store", signal: controller.signal, headers: { Authorization: `Bearer ${token}` },
    }).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!controller.signal.aborted) setResult({ ...data, key: queryKey });
    }).catch(() => {
      if (!controller.signal.aborted) setErrorKey(queryKey);
    });
    return () => controller.abort();
  }, [token, status, page, queryKey, monitor, alert]);

  async function act(item: MonitorAlert, { next, reason, transferHash }: { next?: AlertStatus; reason?: string; transferHash?: string } = {}) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setUpdatedAlert(undefined);
    setStale(false);
    try {
      const response = await fetch("/api/monitor-alerts", {
        method: "POST", cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(next ? { action: "status", id: item.id, status: next, revision: item.status_revision, reason }
          : { action: "case", id: item.id, lang }),
      });
      if (response.status === 409) {
        setStale(true);
        setMessage(ru ? "Статус уже изменился. Обновите очередь и проверьте историю." : "The status has changed. Refresh the queue and check the history.");
        return;
      }
      if (!response.ok) throw new Error();
      window.dispatchEvent(new Event("wallet-alerts-changed"));
      if (!next) {
        const { id } = await response.json();
        router.push(href(transferHash ? alertTransferPath(id, transferHash) : `/cases/${id}`, lang));
      } else {
        setPage(0);
        setRevision(value => value + 1);
        setClosing(undefined);
        setUpdatedAlert(item.id);
        setMessage(ru ? `Статус изменён на «${label(next)}».` : `Status changed to ${label(next)}.`);
      }
    } catch {
      setMessage(ru ? "Действие не выполнено. Попробуйте ещё раз." : "The action failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return <section id="monitoring-alerts" className="glass scroll-mt-24 rounded-2xl p-5">
    <h2 className="text-xl font-semibold">{ru ? "Очередь мониторинга" : "Monitoring alerts"}</h2>
    {monitor && <p className="mt-2 text-sm text-ink-soft">{ru ? "Алерты выбранного адреса." : "Alerts for the selected address."}{" "}
      <a className="text-brand underline" href={href("/monitoring/alerts", lang)}>{ru ? "Показать все адреса" : "Show all addresses"}</a></p>}
    {alert && <p className="mt-2 text-sm"><a className="text-brand underline" href={href("/monitoring/alerts", lang)}>{ru ? "Вся очередь алертов" : "All monitoring alerts"}</a></p>}
    {!alert && <div role="group" aria-label={ru ? "Фильтр по статусу" : "Filter by status"} className="mt-3 flex flex-wrap gap-2">
      {ALERT_STATUSES.map(value => <button key={value} type="button" aria-pressed={status === value}
        className={`${button} ${status === value ? "border-brand text-brand" : ""}`} disabled={busy}
        onClick={() => { setStatus(value); setPage(0); setMessage(""); setStale(false); setUpdatedAlert(undefined); setClosing(undefined); }}>{label(value)}</button>)}
    </div>}
    {message && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
      <p role="status" className={stale ? "text-warn" : "text-ink-soft"}>{message}</p>
      {!alert && updatedAlert && <a className="text-brand underline" href={href(`/monitoring/alerts?alert=${updatedAlert}#monitoring-alerts`, lang)}>
        {ru ? "Открыть алерт" : "Open alert"}
      </a>}
      {stale && <button type="button" className={button} onClick={() => {
        setStale(false);
        setMessage("");
        setRevision(value => value + 1);
      }}>{ru ? "Обновить очередь" : "Refresh queue"}</button>}
    </div>}
    {errorKey === queryKey ? <div className="mt-3 flex flex-wrap items-center gap-3">
      <p role="status" className="text-sm text-warn">{ru ? "Не удалось загрузить очередь." : "Could not load alerts."}</p>
      <button className={button} onClick={() => setRevision(value => value + 1)}>{ru ? "Повторить" : "Retry"}</button>
    </div> : !current ? <p className="mt-3 text-sm text-ink-soft" role="status">{ru ? "Загружаем алерты…" : "Loading alerts…"}</p>
      : current.alerts.length === 0 && <p className="mt-3 text-sm text-ink-soft">{alert ? (ru ? "Алерт недоступен в этом аккаунте." : "This alert is unavailable in this account.") : (ru ? "Алертов с этим статусом пока нет." : "No alerts with this status yet.")}</p>}
    <ul className="mt-2 divide-y divide-rule">
      {current?.alerts.map(alert => <li key={alert.id} className="space-y-3 py-4">
        <div>
          <p className="break-all font-mono text-sm">{alert.monitor.address}</p>
          <p className="text-xs text-ink-soft">{alert.monitor.chain === "bitcoin" ? "BTC" : "TRON"} · {fmtDateTime(alert.created_at, lang)} UTC</p>
        </div>
        <div className="space-y-1 text-sm">
          {alert.changes.risk && <p>{ru ? "Изменение риска" : "Risk change"} · {alert.changes.risk.before} → {alert.changes.risk.after}{alert.changes.risk.previousScore != null && alert.changes.risk.score != null && <> · {alert.changes.risk.previousScore} → {alert.changes.risk.score}</>}</p>}
          {alert.changes.personalLists && <p>{ru ? "Совпадения с личными списками" : "Personal list matches"} · {alert.changes.personalLists.before} → {alert.changes.personalLists.after}</p>}
          {!!alert.changes.transactions?.length && <details>
            <summary className="cursor-pointer">{ru ? "Новые транзакции" : "New transactions"} · {alert.changes.transactions.length}</summary>
            <ul className="mt-2 space-y-2">{alert.changes.transactions.map(txId => {
              const hash = normalizeTransactionHash(txId);
              return <li key={txId} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <a className="break-all font-mono text-brand underline" href={transactionUrl({ txId, asset: alert.monitor.chain === "bitcoin" ? "BTC" : "USDT" })} target="_blank" rel="noreferrer">{txId}</a>
                {hash && (alert.case_id ? <a className="text-brand underline" href={href(alertTransferPath(alert.case_id, hash), lang)}>
                  {ru ? "Найти на графе кейса" : "Find on case graph"}</a>
                  : <button type="button" className={button} disabled={busy} onClick={() => void act(alert, { transferHash: hash })}>
                    {ru ? "Создать кейс и найти перевод" : "Create case and find transfer"}</button>)}
              </li>;
            })}</ul>
          </details>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label={ru ? "Статус алерта" : "Alert status"} className={`${button} bg-paper`}
            value={alert.status} disabled={busy || stale}
            onChange={event => {
              const next = event.target.value as AlertStatus;
              if (next === "closed") {
                setClosing(previous => previous?.id === alert.id ? previous : { id: alert.id, reason: "" });
                return;
              }
              setClosing(undefined);
              if (next !== alert.status) void act(alert, { next });
            }}>
            {ALERT_STATUSES.map(value => <option key={value} value={value}>{label(value)}</option>)}
          </select>
          {alert.report_id && <a className={button} href={href(`/account?report=${alert.report_id}#saved-report`, lang)}>
            {ru ? "Отчёт на момент алерта" : "Report at alert time"}
          </a>}
          {alert.case_id
            ? <a className={button} href={href(`/cases/${alert.case_id}`, lang)}>{ru ? "Открыть кейс" : "Open case"}</a>
            : <button className={button} disabled={busy} onClick={() => void act(alert)}>{ru ? "Создать кейс" : "Create case"}</button>}
        </div>
        {alert.status === "closed" && alert.close_reason && <p className="whitespace-pre-wrap break-words text-sm">
          <span className="font-medium">{ru ? "Причина закрытия" : "Closure reason"}</span>{" · "}{alert.close_reason}
        </p>}
        {closing?.id === alert.id && alert.status !== "closed" && <form className="space-y-2 rounded-lg border border-rule p-3" onSubmit={event => {
          event.preventDefault();
          if (closing.reason.trim()) void act(alert, { next: "closed", reason: closing.reason.trim() });
        }}>
          <label className="block text-sm">{ru ? "Причина закрытия" : "Closure reason"}
            <textarea className="mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2" rows={2} required maxLength={ALERT_CLOSE_REASON_MAX}
              autoFocus value={closing.reason} disabled={busy}
              onChange={event => setClosing({ id: alert.id, reason: event.target.value })} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button className={`${button} bg-brand text-brand-ink`} disabled={busy || stale || !closing.reason.trim()}>
              {ru ? "Закрыть алерт" : "Close alert"}
            </button>
            <button type="button" className={button} disabled={busy} onClick={() => setClosing(undefined)}>{ru ? "Отмена" : "Cancel"}</button>
          </div>
        </form>}
        <AlertStatusHistory item={alert} token={token} lang={lang} />
      </li>)}
    </ul>
    {(page > 0 || current?.more) && <div className="mt-3 flex flex-wrap gap-2">
      <button className={button} disabled={page === 0 || busy} onClick={() => setPage(page - 1)}>{ru ? "Назад" : "Previous"}</button>
      <button className={button} disabled={!current?.more || busy} onClick={() => setPage(page + 1)}>{ru ? "Дальше" : "Next"}</button>
    </div>}
  </section>;
}
