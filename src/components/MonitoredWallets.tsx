"use client";

import { useEffect, useState, type FormEvent } from "react";
import { MonitoringCoverage } from "@/components/MonitoringCoverage";
import { fmtDate, fmtDateTime, href, type Lang } from "@/lib/i18n";
import { ALERT_LABELS, monitorAddressPath, monitorActionError, type MonitoredWallet } from "@/lib/monitor/model";
import { failureText } from "@/lib/monitor/failure";
import { monitorWindow } from "@/lib/monitor/schedule";
import { useBrowserSession } from "@/lib/storage/use-session";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { Button, buttonClass } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";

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
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  const account = href("/account", lang);
  const destination = selected ? `/radar?wallet=${selected}` : focusAddress ? monitorAddressPath(focusAddress) : undefined;
  const next = destination ? `?${new URLSearchParams({ next: href(destination, lang) })}` : "";
  if (!session) return <a className={buttonClass("secondary", "sm")} href={account + next}>{ru ? "Войти через кабинет" : "Sign in through your account"}</a>;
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
    ownerFetch("/api/monitoring", token, { signal: controller.signal })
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
      const response = await ownerFetch("/api/monitoring", token, { method: "POST", json: body });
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
    <section className="rounded-md border border-rule bg-surface p-5"><MonitoringCoverage lang={lang} /></section>
    {selected || focusAddress ? <a className={buttonClass("secondary", "sm")} href={href("/radar", lang)}>{ru ? "Все кошельки" : "All wallets"}</a>
      : <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label={ru ? "Фильтр кошельков" : "Wallet filter"} className="flex flex-wrap gap-2">
        {wallets && wallets.length > 0 && (Object.keys(filters) as Filter[]).map(value =>
          <Button key={value} size="sm" aria-pressed={filter === value}
            className="aria-pressed:border-brand aria-pressed:text-brand" onClick={() => setFilter(value)}>
            {filters[value][lang]}
          </Button>)}
      </div>
      {!adding && wallets && wallets.length > 0 &&
        <Button size="sm" onClick={() => { setAdding(true); setMessage(""); }}>{ru ? "Добавить адрес" : "Add address"}</Button>}
    </div>}
    {(adding || targetMissing) && <form className="rounded-md border border-rule bg-surface space-y-3 p-5" onSubmit={submit}>
      <label className="block text-sm">{ru ? "Адрес TRON или BTC" : "TRON or BTC address"}
        <Input mono className="mt-1 w-full" required readOnly={Boolean(focusAddress)} maxLength={100} value={address} onChange={event => setAddress(event.target.value)} />
      </label>
      <label className="block text-sm">{ru ? "Подпись (необязательно)" : "Label (optional)"}
        <Input className="mt-1 w-full" maxLength={60} value={label} onChange={event => setLabel(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy || !address.trim()}>{ru ? "Начать мониторинг" : "Start monitoring"}</Button>
        {!focusAddress && <Button size="sm" disabled={busy} onClick={() => setAdding(false)}>{ru ? "Отмена" : "Cancel"}</Button>}
      </div>
    </form>}
    {message && <p role="status" className="text-sm text-ink-soft">{message}</p>}
    {readError ? <div className="space-y-2">
      <p role="status">{ru ? "Не удалось загрузить кошельки." : "Could not load monitored wallets."}</p>
      <Button size="sm" onClick={() => setRevision(value => value + 1)}>{ru ? "Повторить" : "Retry"}</Button>
    </div> : !wallets ? <p role="status">{ru ? "Загружаем кошельки…" : "Loading wallets…"}</p>
      : targetMissing ? null : selected && !rows?.length ? <p role="status">{ru ? "Кошелёк недоступен." : "Wallet is unavailable."}</p>
      : !wallets.length && !adding ? <section className="rounded-md border border-rule bg-surface space-y-3 p-5">
        <p>{ru ? "Добавьте адрес TRON или BTC, чтобы получать алерты об изменениях." : "Add a TRON or BTC address to receive alerts when it changes."}</p>
        <Button size="sm" onClick={() => setAdding(true)}>{ru ? "Добавить адрес" : "Add address"}</Button>
      </section> : !rows?.length && !adding && <p>{ru ? "По этому фильтру кошельков нет." : "No wallets match this filter."}</p>}
    {rows?.length ? <ul className="rounded-md border border-rule bg-surface divide-y divide-rule">
      {rows.map(wallet => {
        const baseline = wallet.report_id, checkedAt = wallet.last_checked_at;
        const eligibleAt = Date.parse(wallet.next_check_at ?? "");
        const scheduled = wallet.active && Number.isFinite(eligibleAt) ? monitorWindow(eligibleAt, Boolean(wallet.last_error)) : undefined;
        const start = scheduled ? new Date(scheduled.start).toISOString() : undefined;
        return <li key={wallet.id} className="min-w-0 space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="font-medium">{chainLabel(wallet.chain)}{wallet.label ? ` · ${wallet.label}` : ""}</p>
          {!wallet.active ? <span className="text-sm text-ink-soft">{filters.paused[lang]}</span> : focusAddress && <span className="text-sm text-brand">{ru ? "Отслеживается" : "Monitoring active"}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-all font-mono text-sm">{wallet.address}</span>
          <Button size="sm" onClick={() => void copy(wallet.address)}>{ru ? "Копировать" : "Copy"}</Button>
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
          <p className="text-sm text-warn-text">{failureText(wallet.last_error, ru)}</p>}
        <p className="text-sm">{ru ? "Новые алерты" : "New alerts"} · {wallet.new_alerts}
          {wallet.latest_alert && ` · ${ru ? "Последний" : "Latest"} ${ALERT_LABELS[wallet.latest_alert.status][lang]} · ${date(wallet.latest_alert.created_at)}`}
        </p>
        {wallet.cases.length > 0 && <ul className="flex flex-wrap gap-2">
          {wallet.cases.map(item => <li key={item.id} className="min-w-0"><a className="break-words text-sm text-brand underline" href={href(`/cases/${item.id}`, lang)}>{item.title}</a></li>)}
        </ul>}
        <div className="flex flex-wrap gap-2">
          {wallet.active && baseline && checkedAt && <Button size="sm" disabled={busy || readError}
            onClick={() => void act({ action: "check", id: wallet.id, baseline, checkedAt })}>
            {checking === wallet.id ? (ru ? "Проверяем…" : "Checking…") : (ru ? "Проверить сейчас" : "Check now")}
          </Button>}
          {wallet.report_id && <a className={buttonClass("secondary", "sm")} href={`${href("/account", lang)}?report=${wallet.report_id}#saved-report`}>{ru ? "Последний отчёт" : "Latest report"}</a>}
          <a className={buttonClass("secondary", "sm")} href={`${href("/monitoring/alerts", lang)}?monitor=${wallet.id}&status=${wallet.new_alerts ? "new" : wallet.latest_alert?.status ?? "new"}`}>{ru ? "Алерты" : "Alerts"}</a>
          <Button size="sm" disabled={busy} onClick={() => setEditing({ id: wallet.id, label: wallet.label ?? "" })}>{ru ? "Изменить подпись" : "Edit label"}</Button>
          <Button size="sm" disabled={busy} onClick={() => void act({ action: wallet.active ? "pause" : "resume", id: wallet.id })}>
            {wallet.active ? (ru ? "Приостановить" : "Pause") : (ru ? "Возобновить" : "Resume")}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => setConfirm(wallet.id)}>{ru ? "Удалить" : "Remove"}</Button>
        </div>
        {feedback?.id === wallet.id && <p role="status" className="text-sm">{feedback.text}
          {" "}<button type="button" disabled={busy} className="text-brand underline" onClick={() => setRevision(value => value + 1)}>{ru ? "Обновить данные" : "Refresh wallet"}</button>
        </p>}
        {editing?.id === wallet.id && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault(); void act({ action: "rename", id: wallet.id, label: editing.label });
        }}>
          <label className="text-sm">{ru ? "Подпись" : "Label"}
            <Input className="mt-1 w-full" maxLength={60} value={editing.label} onChange={event => setEditing({ id: wallet.id, label: event.target.value })} />
          </label>
          <Button type="submit" size="sm" disabled={busy}>{ru ? "Сохранить" : "Save"}</Button>
          <Button size="sm" disabled={busy} onClick={() => setEditing(undefined)}>{ru ? "Отмена" : "Cancel"}</Button>
        </form>}
        {confirm === wallet.id && <div className="space-y-2 rounded-lg border border-rule p-3">
          <p className="text-sm">{ru ? "Удалить адрес из мониторинга? Алерты, кейсы и отчёты сохранятся." : "Remove this address from monitoring? Alerts, cases and reports will be retained."}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void act({ action: "archive", id: wallet.id })}>{ru ? "Подтвердить удаление" : "Confirm removal"}</Button>
            <Button size="sm" disabled={busy} onClick={() => setConfirm(undefined)}>{ru ? "Отмена" : "Cancel"}</Button>
          </div>
        </div>}
      </li>;
      })}
    </ul> : null}
  </div>;
}
