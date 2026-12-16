"use client";

import { useEffect, useState, type FormEvent } from "react";
import { MonitoringCoverage } from "@/components/MonitoringCoverage";
import { fmtDate, fmtDateTime, href, type Lang } from "@/lib/i18n";
import { monitorAddressPath, monitorActionError, type MonitoredWallet } from "@/lib/monitor/model";
import { STATE_ONE, taskPath } from "@/core/tasks/model";
import { taskListPath } from "@/core/tasks/TaskList";
import { failureText } from "@/lib/monitor/failure";
import { monitorWindow } from "@/lib/monitor/schedule";
import { useBrowserSession } from "@/lib/storage/use-session";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { MoreMenu } from "@/components/MoreMenu";
import { AddressText } from "@/components/ui/AddressText";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Input, Select } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";

const filters = {
  all: { ru: "Все", en: "All" }, signals: { ru: "С открытыми сигналами", en: "With open signals" },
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
  if (session === undefined) return <p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  const destination = selected ? `/radar?wallet=${selected}` : focusAddress ? monitorAddressPath(focusAddress) : "/radar";
  if (!session) return <SignInPrompt lang={lang} next={destination} what={ru ? "Радар" : "Radar"} />;
  return <WalletList key={`${session.user.id}:${selected ?? focusAddress ?? ""}`} token={session.access_token} lang={lang} selected={selected} focusAddress={focusAddress} />;
}

function WalletList({ token, lang, selected, focusAddress }: { token: string; lang: Lang; selected?: string; focusAddress?: string }) {
  const ru = lang === "ru";
  const [wallets, setWallets] = useState<MonitoredWallet[]>();
  const [filter, setFilter] = useState<Filter>("all");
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
        const { changed, signal } = await response.json();
        window.dispatchEvent(new Event("tasks-changed"));
        setFeedback({ id: body.id, text: signal
          ? (ru ? "Риск вырос: сигнал отправлен во «Входящие»." : "The risk rose: a signal went to the inbox.")
          : changed ? (ru ? "Отчёт изменился, но риск не вырос: сигнала нет." : "The report changed, but the risk did not rise: no signal.")
            : (ru ? "Проверка завершена. Изменений нет." : "Check complete. No changes.") });
        setFilter("all");
      }
      if (body.action === "add") { setAddress(focusAddress ?? ""); setWallets(undefined); setLabel(""); setFilter("all"); }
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

  const date = (value: string | null) => value ? `${fmtDateTime(value, lang)} UTC` : "—";
  const rows = wallets?.filter(wallet => selected ? wallet.id === selected
    : focusAddress ? wallet.address === focusAddress : filter === "all" || (filter === "signals" ? wallet.task !== null : filter === "error" ? wallet.last_error : !wallet.active));

  const targetMissing = Boolean(focusAddress && wallets && !readError && !rows?.length);
  const removing = wallets?.find(wallet => wallet.id === confirm);
  return <section aria-labelledby="radar-watched" className="space-y-5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 id="radar-watched" className="type-h2">{ru ? "Адреса под наблюдением" : "Watched addresses"}</h2>
      {wallets && <p className="text-sm text-ink-soft tabular-nums">{ru ? "Активных" : "Active"} · {wallets.filter(wallet => wallet.active).length} {ru ? "из" : "of"} 5</p>}
    </div>
    {selected || focusAddress ? <ButtonLink size="sm" href={href("/radar", lang)}>{ru ? "Все адреса" : "All addresses"}</ButtonLink>
      : wallets && wallets.length > 0 && <div className="max-w-xs">
        <Field label={ru ? "Показать" : "Show"}>
          <Select value={filter} onChange={event => setFilter(event.target.value as Filter)}>
            {(Object.keys(filters) as Filter[]).map(value => <option key={value} value={value}>{filters[value][lang]}</option>)}
          </Select>
        </Field>
      </div>}
    {((!selected && !focusAddress) || targetMissing) && <form id="radar-add" className="scroll-mt-24 space-y-4 rounded-md border border-rule bg-surface p-5" onSubmit={submit}>
      <h3 className="type-h3">{ru ? "Добавить адрес" : "Add an address"}</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"}>
          <Input mono required readOnly={Boolean(focusAddress)} maxLength={100} autoComplete="off" spellCheck={false} value={address} onChange={event => setAddress(event.target.value)} />
        </Field>
        <Field label={ru ? "Подпись" : "Label"} optionalLabel={ru ? "необязательно" : "optional"}>
          <Input maxLength={60} value={label} onChange={event => setLabel(event.target.value)} />
        </Field>
      </div>
      <Button type="submit" disabled={!address.trim()} loading={busy} loadingLabel={ru ? "Добавляем…" : "Adding…"}>{ru ? "Добавить в радар" : "Add to the radar"}</Button>
    </form>}
    {message && <p role="status" className="text-sm text-ink-soft">{message}</p>}
    {readError ? <Notice kind="error" live title={ru ? "Адреса не загрузились" : "Addresses did not load"}
      action={<Button size="sm" onClick={() => setRevision(value => value + 1)}>{ru ? "Повторить" : "Retry"}</Button>}>
      {ru ? "Список под наблюдением не изменился. Повторите загрузку." : "Your watch list is unchanged. Try loading again."}
    </Notice> : !wallets ? <p role="status" className="text-ink-soft">{ru ? "Загружаем адреса…" : "Loading addresses…"}</p>
      : targetMissing ? null : selected && !rows?.length ? <Notice kind="warn" live>{ru ? "Этот адрес недоступен." : "This address is unavailable."}</Notice>
      : !wallets.length ? <p className="text-ink-soft">{ru ? "Под наблюдением нет адресов. Добавьте адрес — проверим его в ближайшее ежедневное окно и сообщим об изменениях."
        : "No addresses are watched yet. Add one and we will check it in the next daily window and report any changes."}</p>
      : !rows?.length && <p>{ru ? "По этому фильтру адресов нет." : "No addresses match this filter."}</p>}
    {rows?.length ? <ul className="divide-y divide-rule rounded-md border border-rule bg-surface">
      {rows.map(wallet => {
        const baseline = wallet.report_id, checkedAt = wallet.last_checked_at;
        const eligibleAt = Date.parse(wallet.next_check_at ?? "");
        const scheduled = wallet.active && Number.isFinite(eligibleAt) ? monitorWindow(eligibleAt, Boolean(wallet.last_error)) : undefined;
        const start = scheduled ? new Date(scheduled.start).toISOString() : undefined;
        return <li key={wallet.id} className="min-w-0 space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="font-medium">{chainLabel(wallet.chain)}{wallet.label ? ` · ${wallet.label}` : ""}</p>
          {!wallet.active ? <span className="text-sm text-ink-soft">{filters.paused[lang]}</span> : focusAddress && <span className="text-sm text-safe-text">{ru ? "Под наблюдением" : "Watched"}</span>}
        </div>
        <AddressText value={wallet.address} copy lang={lang} />
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-ink-soft">{ru ? "Уровень и балл" : "Risk and score"}</dt>
            <dd>{wallet.score !== null && wallet.level ? `${riskLabels[wallet.level][lang]} · ${wallet.score}/100` : "—"}</dd></div>
          <div><dt className="text-ink-soft">{ru ? "Последняя проверка" : "Last check"}</dt><dd>{date(wallet.last_checked_at)}</dd></div>
          <div><dt className="text-ink-soft">{wallet.active && wallet.last_error
            ? (ru ? "Окно повтора" : "Retry window") : (ru ? "Следующее окно проверки" : "Next check window")}</dt>
            <dd>{scheduled && start
              ? <time dateTime={start}>{fmtDate(scheduled.start, lang)} · {utcHour.format(scheduled.start)}–{utcHour.format(scheduled.end)}&nbsp;UTC</time> : "—"}</dd></div>
        </dl>
        {wallet.last_error && !(feedback?.id === wallet.id && feedback.text === failureText(wallet.last_error, ru)) &&
          <Notice kind="warn">{failureText(wallet.last_error, ru)}</Notice>}
        <p className="text-sm">{wallet.task ? `${ru ? "Открытая задача" : "Open task"} · ${STATE_ONE[wallet.task.state][lang]} · ${ru ? "сигналов" : "signals"} ${wallet.task.signal_count} · ${date(wallet.task.updated_at)}`
          : (ru ? "Открытых сигналов нет" : "No open signals")}</p>
        {wallet.cases.length > 0 && <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {wallet.cases.map(item => <li key={item.id} className="min-w-0"><a className="link break-words text-sm" href={href(`/cases/${item.id}`, lang)}>{item.title}</a></li>)}
        </ul>}
        <div className="flex flex-wrap gap-2">
          {wallet.active && baseline && checkedAt && <Button size="sm" disabled={busy || readError}
            onClick={() => void act({ action: "check", id: wallet.id, baseline, checkedAt })}>
            {checking === wallet.id ? (ru ? "Проверяем…" : "Checking…") : (ru ? "Проверить сейчас" : "Check now")}
          </Button>}
          <ButtonLink size="sm" href={href(wallet.task ? taskPath(wallet.task.id, true) : taskListPath("radar", "open"), lang)}>{ru ? "Сигналы" : "Signals"}</ButtonLink>
          <MoreMenu label={ru ? "Ещё" : "More"}>
            {wallet.report_id && <ButtonLink variant="quiet" size="sm" href={`${href("/account", lang)}?report=${wallet.report_id}#saved-report`}>{ru ? "Последний отчёт" : "Latest report"}</ButtonLink>}
            <Button variant="quiet" size="sm" disabled={busy} onClick={() => setEditing({ id: wallet.id, label: wallet.label ?? "" })}>{ru ? "Изменить подпись" : "Edit label"}</Button>
            <Button variant="quiet" size="sm" disabled={busy} onClick={() => void act({ action: wallet.active ? "pause" : "resume", id: wallet.id })}>
              {wallet.active ? (ru ? "Приостановить" : "Pause") : (ru ? "Возобновить" : "Resume")}
            </Button>
            <Button variant="quiet" size="sm" className="text-danger-text" disabled={busy} onClick={() => setConfirm(wallet.id)}>{ru ? "Убрать из радара…" : "Remove from the radar…"}</Button>
          </MoreMenu>
        </div>
        {feedback?.id === wallet.id && <div role="status" className="flex flex-wrap items-center gap-3 text-sm"><p>{feedback.text}</p>
          <Button variant="quiet" size="sm" disabled={busy} onClick={() => setRevision(value => value + 1)}>{ru ? "Обновить данные" : "Refresh wallet"}</Button>
        </div>}
        {editing?.id === wallet.id && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault(); void act({ action: "rename", id: wallet.id, label: editing.label });
        }}>
          <Field label={ru ? "Подпись" : "Label"}>
            <Input maxLength={60} value={editing.label} onChange={event => setEditing({ id: wallet.id, label: event.target.value })} />
          </Field>
          <Button type="submit" size="sm" disabled={busy}>{ru ? "Сохранить подпись" : "Save label"}</Button>
          <Button variant="quiet" size="sm" disabled={busy} onClick={() => setEditing(undefined)}>{ru ? "Отмена" : "Cancel"}</Button>
        </form>}
      </li>;
      })}
    </ul> : null}
    <ConfirmDialog open={!!removing} busy={busy} title={ru ? `Убрать ${removing?.label || "адрес"} из радара?` : `Remove ${removing?.label || "this address"} from the radar?`}
      confirmLabel={ru ? "Убрать из радара" : "Remove from the radar"} cancelLabel={ru ? "Отмена" : "Cancel"}
      onConfirm={() => removing && void act({ action: "archive", id: removing.id })} onCancel={() => setConfirm(undefined)}>
      {removing && <p className="break-all font-mono text-sm" translate="no">{removing.address}</p>}
      <p className="mt-2">{ru ? "Сигналы, кейсы и отчёты сохранятся." : "Signals, cases and reports are kept."}</p>
    </ConfirmDialog>
    <Disclosure tone="panel" summary={ru ? "Что проверяем каждый день" : "What we check every day"}><MonitoringCoverage lang={lang} /></Disclosure>
  </section>;
}
