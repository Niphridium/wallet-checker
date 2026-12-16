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
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Field, Select, Textarea } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { Tabs } from "@/components/ui/Tabs";
import { Disclosure } from "@/components/ui/Disclosure";

const filterLabels: Record<AlertStatus, Record<Lang, string>> = {
  new: { ru: "Новые", en: "New" }, in_progress: { ru: "В работе", en: "In progress" }, closed: { ru: "Закрытые", en: "Closed" },
};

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
    ownerFetch(`/api/monitor-alerts?${search}`, token, { signal: controller.signal }).then(async response => {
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
      const response = await ownerFetch("/api/monitor-alerts", token, { method: "POST", json: next ? { action: "status", id: item.id, status: next, revision: item.status_revision, reason }
          : { action: "case", id: item.id, lang } });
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

  return <section id="monitoring-alerts" className="rounded-md border border-rule bg-surface scroll-mt-24 p-5">
    <h2 className="text-xl font-semibold">{ru ? "Очередь сигналов" : "Signal queue"}</h2>
    {monitor && <p className="mt-2 text-sm text-ink-soft">{ru ? "Сигналы выбранного адреса." : "Signals for the selected address."}{" "}
      <a className="link" href={href("/monitoring/alerts", lang)}>{ru ? "Показать все адреса" : "Show all addresses"}</a></p>}
    {alert && <p className="mt-2 text-sm"><a className="link" href={href("/monitoring/alerts", lang)}>{ru ? "Все сигналы" : "All signals"}</a></p>}
    {!alert && <div className="mt-3"><Tabs label={ru ? "Состояние сигналов" : "Signal status"} current={status}
      items={ALERT_STATUSES.map(value => ({ id: value, label: filterLabels[value][lang] }))}
      onSelect={id => {
        const value = ALERT_STATUSES.find(item => item === id);
        if (busy || !value) return;
        setStatus(value); setPage(0); setMessage(""); setStale(false); setUpdatedAlert(undefined); setClosing(undefined);
      }} /></div>}
    {message && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
      <p role="status" className={stale ? "text-warn-text" : "text-ink-soft"}>{message}</p>
      {!alert && updatedAlert && <a className="link" href={href(`/monitoring/alerts?alert=${updatedAlert}#monitoring-alerts`, lang)}>
        {ru ? "Открыть сигнал" : "Open signal"}
      </a>}
      {stale && <Button size="sm" onClick={() => {
        setStale(false);
        setMessage("");
        setRevision(value => value + 1);
      }}>{ru ? "Обновить очередь" : "Refresh queue"}</Button>}
    </div>}
    {errorKey === queryKey ? <div className="mt-3"><Notice kind="error" live action={<Button size="sm" onClick={() => setRevision(value => value + 1)}>{ru ? "Повторить" : "Retry"}</Button>}>
      {ru ? "Не удалось загрузить сигналы." : "Could not load signals."}
    </Notice></div> : !current ? <p className="mt-3 text-sm text-ink-soft" role="status">{ru ? "Загружаем сигналы…" : "Loading signals…"}</p>
      : current.alerts.length === 0 && <p className="mt-3 text-sm text-ink-soft">{alert ? (ru ? "Сигнал недоступен в этом аккаунте." : "This signal is unavailable in this account.") : (ru ? "Сигналов в этом состоянии нет." : "No signals in this state.")}</p>}
    <ul className="mt-2 divide-y divide-rule">
      {current?.alerts.map(alert => <li key={alert.id} className="space-y-3 py-4">
        <div>
          <p className="break-all font-mono text-sm">{alert.monitor.address}</p>
          <p className="text-xs text-ink-soft">{chainLabel(alert.monitor.chain)} · {fmtDateTime(alert.created_at, lang)} UTC</p>
        </div>
        <div className="space-y-1 text-sm">
          {alert.changes.risk && <p>{ru ? "Изменение риска" : "Risk change"} · {alert.changes.risk.before} → {alert.changes.risk.after}{alert.changes.risk.previousScore != null && alert.changes.risk.score != null && <> · {alert.changes.risk.previousScore} → {alert.changes.risk.score}</>}</p>}
          {alert.changes.personalLists && <p>{ru ? "Совпадения с личными списками" : "Personal list matches"} · {alert.changes.personalLists.before} → {alert.changes.personalLists.after}</p>}
          {!!alert.changes.transactions?.length && <Disclosure summary={ru ? "Новые транзакции" : "New transactions"} count={alert.changes.transactions.length}>
            <ul className="space-y-2">{alert.changes.transactions.map(txId => {
              const hash = normalizeTransactionHash(txId);
              return <li key={txId} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <a className="link break-all font-mono" href={transactionUrl({ txId, asset: alert.monitor.chain === "bitcoin" ? "BTC" : "USDT" })} target="_blank" rel="noreferrer">{txId}</a>
                {hash && (alert.case_id ? <a className="link" href={href(alertTransferPath(alert.case_id, hash), lang)}>
                  {ru ? "Найти на графе кейса" : "Find on case graph"}</a>
                  : <Button size="sm" disabled={busy} onClick={() => void act(alert, { transferHash: hash })}>
                    {ru ? "Создать кейс и найти перевод" : "Create case and find transfer"}</Button>)}
              </li>;
            })}</ul>
          </Disclosure>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label={ru ? "Состояние сигнала" : "Signal state"}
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
          </Select>
          {alert.report_id && <ButtonLink size="sm" href={href(`/account?report=${alert.report_id}#saved-report`, lang)}>
            {ru ? "Отчёт на момент сигнала" : "Report at signal time"}
          </ButtonLink>}
          {alert.case_id
            ? <ButtonLink size="sm" href={href(`/cases/${alert.case_id}`, lang)}>{ru ? "Открыть кейс" : "Open case"}</ButtonLink>
            : <Button size="sm" disabled={busy} onClick={() => void act(alert)}>{ru ? "Создать кейс" : "Create case"}</Button>}
        </div>
        {alert.status === "closed" && alert.close_reason && <p className="whitespace-pre-wrap break-words text-sm">
          <span className="font-medium">{ru ? "Причина закрытия" : "Closure reason"}</span>{" · "}{alert.close_reason}
        </p>}
        {closing?.id === alert.id && alert.status !== "closed" && <form className="space-y-2 rounded-md border border-rule p-3" onSubmit={event => {
          event.preventDefault();
          if (closing.reason.trim()) void act(alert, { next: "closed", reason: closing.reason.trim() });
        }}>
          <Field label={ru ? "Причина закрытия" : "Closure reason"} required>
            <Textarea className="w-full" rows={2} maxLength={ALERT_CLOSE_REASON_MAX}
              autoFocus value={closing.reason} disabled={busy}
              onChange={event => setClosing({ id: alert.id, reason: event.target.value })} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={busy || stale || !closing.reason.trim()}>
              {ru ? "Закрыть сигнал" : "Close signal"}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => setClosing(undefined)}>{ru ? "Отмена" : "Cancel"}</Button>
          </div>
        </form>}
        <AlertStatusHistory item={alert} token={token} lang={lang} />
      </li>)}
    </ul>
    {(page > 0 || current?.more) && <div className="mt-3 flex flex-wrap gap-2">
      <Button size="sm" disabled={page === 0 || busy} onClick={() => setPage(page - 1)}>{ru ? "Назад" : "Previous"}</Button>
      <Button size="sm" disabled={!current?.more || busy} onClick={() => setPage(page + 1)}>{ru ? "Дальше" : "Next"}</Button>
    </div>}
  </section>;
}
