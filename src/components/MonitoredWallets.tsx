"use client";

import { useEffect, useState, type FormEvent } from "react";
import { MonitoringCoverage } from "@/components/MonitoringCoverage";
import type { Session } from "@supabase/supabase-js";
import { fmtDate, fmtDateTime, href, type Lang } from "@/lib/i18n";
import { ALERT_LABELS, monitorAddressPath, monitorActionError, type MonitoredWallet } from "@/lib/monitor/model";
import { failureText } from "@/lib/monitor/failure";
import { monitorWindow } from "@/lib/monitor/schedule";
import { browserStorage } from "@/lib/storage/browser";

const button = "rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";
const input = "mt-1 w-full rounded-lg border border-rule bg-paper px-3 py-2";
const filters = {
  all: { ru: "Все", en: "All" }, alerts: { ru: "С новыми алертами", en: "New alerts" },
  error: { ru: "С ошибкой", en: "With errors" }, paused: { ru: "На паузе", en: "Paused" },
} as const;
const riskLabels = { low: { ru: "Низкий", en: "Low" }, medium: { ru: "Средний", en: "Medium" }, high: { ru: "Высокий", en: "High" } };
const utcHour = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
type Filter = keyof typeof filters;
type Action = { action: "add"; address: string; label: string }
  | { action: "check"; id: string; baseline: string; checkedAt: string }
  | { action: "rename"; id: string; label: string }
  | { action: "pause" | "resume" | "archive"; id: string };

export function MonitoredWallets({ url, publicKey, lang, selected, focusAddress }: { url: string; publicKey: string; lang: Lang; selected?: string; focusAddress?: string }) {
  const client = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null>();
  const ru = lang === "ru";
  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, [client]);
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  const account = href("/account", lang);
  const destination = selected ? `/radar?wallet=${selected}` : focusAddress ? monitorAddressPath(focusAddress) : undefined;
  const next = destination ? `?${new URLSearchParams({ next: href(destination, lang) })}` : "";
  if (!session) return <a className={button} href={account + next}>{ru ? "Войти через кабинет" : "Sign in through your account"}</a>;
  return <WalletList key={`${session.user.id}:${selected ?? focusAddress ?? ""}`} token={session.access_token} lang={lang} selected={selected} focusAddress={focusAddress} />;
}

function WalletList({ token, lang, selected, focusAddress }: { token: string; lang: Lang; selected?: string; focusAddress?: string }) {
  const ru = lang === "ru";
  const [wallets, setWallets] = useState<MonitoredWallet[]>();
  const [filter, setFilter] = useState<Filter>("all");
  const [adding, setAdding] = useState(false);
  const [address, setAddress] = useState(focusAddress ?? "");
  const [label, setLabel] = useState("");
  const [editing, setEditing] = useState<{ id: string; label: string }>();
  const [confirm, setConfirm] = useState<string>();
  const [checking, setChecking] = useState<string>();
  const [feedback, setFeedback] = useState<{ id: string; text: string }>();
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/monitoring", { signal: controller.signal, cache: "no-store", headers: { Authorization: `Bearer ${token}` } })
      .then(async response => {
        if (!response.ok) throw new Error();
        const { wallets } = await response.json();
        if (!controller.signal.aborted) { setWallets(wallets); setReadError(false); }
      }).catch(() => { if (!controller.signal.aborted) setReadError(true); });
    return () => controller.abort();
  }, [token, revision]);

  async function act(body: Action) {
    if (busy) return;
    setBusy(true);
    setFeedback(undefined);
    if (body.action === "check") setChecking(body.id);
    setMessage("");
    try {
      const response = await fetch("/api/monitoring", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) {
        const { error, reason } = await response.json();
        if (error === "monitor_failed" && body.action === "check") {
          setFeedback({ id: body.id, text: failureText(reason, ru) });
          setRevision(value => value + 1);
          return;
        }
        if (error === "provider_error" && reason && body.action === "add") {
          setMessage(failureText(reason, ru, true));
          return;
        }
        throw new Error(error ?? "unavailable");
      }
      if (body.action === "check") {
        const { changed } = await response.json();
        window.dispatchEvent(new Event("wallet-alerts-changed"));
        setFeedback({ id: body.id, text: changed
          ? (ru ? "Обнаружены изменения. Создан новый алерт." : "Changes detected. New alert created.")
          : (ru ? "Проверка завершена. Новых алертов нет." : "Check complete. No new alerts.") });
        setFilter("all");
      }
      if (body.action === "add") { setAdding(false); setAddress(focusAddress ?? ""); setWallets(undefined); setLabel(""); setFilter("all"); }
      setEditing(undefined);
      setConfirm(undefined);
      setRevision(value => value + 1);
    } catch (error) {
      const text = monitorActionError(error instanceof Error ? error.message : "", ru);
      if (body.action === "check") { setFeedback({ id: body.id, text }); setRevision(value => value + 1); }
      else setMessage(text);
    } finally { setBusy(false); setChecking(undefined); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void act({ action: "add", address, label });
  }

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setMessage(ru ? "Адрес скопирован." : "Address copied.");
    } catch { setMessage(ru ? "Не удалось скопировать адрес." : "Could not copy the address."); }
  }

  const date = (value: string | null) => value ? `${fmtDateTime(value, lang)} UTC` : "—";
  const rows = wallets?.filter(wallet => selected ? wallet.id === selected
    : focusAddress ? wallet.address === focusAddress : filter === "all" || (filter === "alerts" ? wallet.new_alerts > 0 : filter === "error" ? wallet.last_error : !wallet.active));

  const targetMissing = Boolean(focusAddress && wallets && !readError && !rows?.length);
  return <div className="space-y-5">
    <section className="glass rounded-xl p-5"><MonitoringCoverage lang={lang} /></section>
    {selected || focusAddress ? <a className={button} href={href("/radar", lang)}>{ru ? "Все кошельки" : "All wallets"}</a>
      : <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label={ru ? "Фильтр кошельков" : "Wallet filter"} className="flex flex-wrap gap-2">
        {wallets && wallets.length > 0 && (Object.keys(filters) as Filter[]).map(value =>
          <button key={value} type="button" aria-pressed={filter === value}
            className={`${button} ${filter === value ? "border-brand text-brand" : ""}`} onClick={() => setFilter(value)}>
            {filters[value][lang]}
          </button>)}
      </div>
      {!adding && wallets && wallets.length > 0 &&
        <button className={button} onClick={() => { setAdding(true); setMessage(""); }}>{ru ? "Добавить адрес" : "Add address"}</button>}
    </div>}
    {(adding || targetMissing) && <form className="glass space-y-3 rounded-xl p-5" onSubmit={submit}>
      <label className="block text-sm">{ru ? "Адрес TRON или BTC" : "TRON or BTC address"}
        <input className={`${input} font-mono`} required readOnly={Boolean(focusAddress)} maxLength={100} value={address} onChange={event => setAddress(event.target.value)} />
      </label>
      <label className="block text-sm">{ru ? "Подпись (необязательно)" : "Label (optional)"}
        <input className={input} maxLength={60} value={label} onChange={event => setLabel(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy || !address.trim()}>{ru ? "Начать мониторинг" : "Start monitoring"}</button>
        {!focusAddress && <button type="button" className={button} disabled={busy} onClick={() => setAdding(false)}>{ru ? "Отмена" : "Cancel"}</button>}
      </div>
    </form>}
    {message && <p role="status" className="text-sm text-ink-soft">{message}</p>}
    {readError ? <div className="space-y-2">
      <p role="status">{ru ? "Не удалось загрузить кошельки." : "Could not load monitored wallets."}</p>
      <button className={button} onClick={() => setRevision(value => value + 1)}>{ru ? "Повторить" : "Retry"}</button>
    </div> : !wallets ? <p role="status">{ru ? "Загружаем кошельки…" : "Loading wallets…"}</p>
      : targetMissing ? null : selected && !rows?.length ? <p role="status">{ru ? "Кошелёк недоступен." : "Wallet is unavailable."}</p>
      : !wallets.length && !adding ? <section className="glass space-y-3 rounded-xl p-5">
        <p>{ru ? "Добавьте адрес TRON или BTC, чтобы получать алерты об изменениях." : "Add a TRON or BTC address to receive alerts when it changes."}</p>
        <button className={button} onClick={() => setAdding(true)}>{ru ? "Добавить адрес" : "Add address"}</button>
      </section> : !rows?.length && !adding && <p>{ru ? "По этому фильтру кошельков нет." : "No wallets match this filter."}</p>}
    {rows?.length ? <ul className="glass divide-y divide-rule rounded-xl">
      {rows.map(wallet => {
        const baseline = wallet.report_id, checkedAt = wallet.last_checked_at;
        const eligibleAt = Date.parse(wallet.next_check_at ?? "");
        const scheduled = wallet.active && Number.isFinite(eligibleAt) ? monitorWindow(eligibleAt, Boolean(wallet.last_error)) : undefined;
        const start = scheduled ? new Date(scheduled.start).toISOString() : undefined;
        return <li key={wallet.id} className="min-w-0 space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="font-medium">{wallet.chain === "bitcoin" ? "BTC" : "TRON"}{wallet.label ? ` · ${wallet.label}` : ""}</p>
          {!wallet.active ? <span className="text-sm text-ink-soft">{filters.paused[lang]}</span> : focusAddress && <span className="text-sm text-brand">{ru ? "Отслеживается" : "Monitoring active"}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-all font-mono text-sm">{wallet.address}</span>
          <button className={button} onClick={() => void copy(wallet.address)}>{ru ? "Копировать" : "Copy"}</button>
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-ink-soft">{ru ? "Уровень и балл" : "Risk and score"}</dt>
            <dd>{wallet.score !== null && wallet.level ? `${riskLabels[wallet.level][lang]} · ${wallet.score}/100` : "—"}</dd></div>
          <div><dt className="text-ink-soft">{ru ? "Последняя проверка" : "Last check"}</dt><dd>{date(wallet.last_checked_at)}</dd></div>
          <div><dt className="text-ink-soft">{wallet.active && wallet.last_error
            ? (ru ? "Окно повтора" : "Retry window") : (ru ? "Следующее окно проверки" : "Next check window")}</dt>
            <dd>{scheduled && start
              ? <time dateTime={start}>{fmtDate(scheduled.start, lang)} · {utcHour.format(scheduled.start)}–{utcHour.format(scheduled.end)} UTC</time> : "—"}</dd></div>
        </dl>
        {wallet.last_error && !(feedback?.id === wallet.id && feedback.text === failureText(wallet.last_error, ru)) &&
          <p className="text-sm text-warn">{failureText(wallet.last_error, ru)}</p>}
        <p className="text-sm">{ru ? "Новые алерты" : "New alerts"} · {wallet.new_alerts}
          {wallet.latest_alert && ` · ${ru ? "Последний" : "Latest"} ${ALERT_LABELS[wallet.latest_alert.status][lang]} · ${date(wallet.latest_alert.created_at)}`}
        </p>
        {wallet.cases.length > 0 && <ul className="flex flex-wrap gap-2">
          {wallet.cases.map(item => <li key={item.id} className="min-w-0"><a className="break-words text-sm text-brand underline" href={href(`/cases/${item.id}`, lang)}>{item.title}</a></li>)}
        </ul>}
        <div className="flex flex-wrap gap-2">
          {wallet.active && baseline && checkedAt && <button className={button + " text-brand"} disabled={busy || readError}
            onClick={() => void act({ action: "check", id: wallet.id, baseline, checkedAt })}>
            {checking === wallet.id ? (ru ? "Проверяем…" : "Checking…") : (ru ? "Проверить сейчас" : "Check now")}
          </button>}
          {wallet.report_id && <a className={button} href={`${href("/account", lang)}?report=${wallet.report_id}#saved-report`}>{ru ? "Последний отчёт" : "Latest report"}</a>}
          <a className={button} href={`${href("/monitoring/alerts", lang)}?monitor=${wallet.id}&status=${wallet.new_alerts ? "new" : wallet.latest_alert?.status ?? "new"}`}>{ru ? "Алерты" : "Alerts"}</a>
          <button className={button} disabled={busy} onClick={() => setEditing({ id: wallet.id, label: wallet.label ?? "" })}>{ru ? "Изменить подпись" : "Edit label"}</button>
          <button className={button} disabled={busy} onClick={() => void act({ action: wallet.active ? "pause" : "resume", id: wallet.id })}>
            {wallet.active ? (ru ? "Приостановить" : "Pause") : (ru ? "Возобновить" : "Resume")}
          </button>
          <button className={button} disabled={busy} onClick={() => setConfirm(wallet.id)}>{ru ? "Удалить" : "Remove"}</button>
        </div>
        {feedback?.id === wallet.id && <p role="status" className="text-sm">{feedback.text}
          {" "}<button disabled={busy} className="text-brand underline" onClick={() => setRevision(value => value + 1)}>{ru ? "Обновить данные" : "Refresh wallet"}</button>
        </p>}
        {editing?.id === wallet.id && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault(); void act({ action: "rename", id: wallet.id, label: editing.label });
        }}>
          <label className="text-sm">{ru ? "Подпись" : "Label"}
            <input className={input} maxLength={60} value={editing.label} onChange={event => setEditing({ id: wallet.id, label: event.target.value })} />
          </label>
          <button className={button} disabled={busy}>{ru ? "Сохранить" : "Save"}</button>
          <button type="button" className={button} disabled={busy} onClick={() => setEditing(undefined)}>{ru ? "Отмена" : "Cancel"}</button>
        </form>}
        {confirm === wallet.id && <div className="space-y-2 rounded-lg border border-rule p-3">
          <p className="text-sm">{ru ? "Удалить адрес из мониторинга? Алерты, кейсы и отчёты сохранятся." : "Remove this address from monitoring? Alerts, cases and reports will be retained."}</p>
          <div className="flex flex-wrap gap-2">
            <button className={button} disabled={busy} onClick={() => void act({ action: "archive", id: wallet.id })}>{ru ? "Подтвердить удаление" : "Confirm removal"}</button>
            <button className={button} disabled={busy} onClick={() => setConfirm(undefined)}>{ru ? "Отмена" : "Cancel"}</button>
          </div>
        </div>}
      </li>;
      })}
    </ul> : null}
  </div>;
}
