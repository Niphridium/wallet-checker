"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { inboxPath, type InboxSource } from "@/core/tasks/inbox";
import { LEGACY_STATUS_LABELS, legacyLines, type LegacyAlert } from "@/core/tasks/legacy";
import { taskError, type TaskState } from "@/core/tasks/model";
import { TaskList } from "@/core/tasks/TaskList";
import { ownerJson } from "@/lib/api/client";
import { chainLabel } from "@/lib/chains/chain";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import { useBrowserSession } from "@/lib/storage/use-session";
import { TaskScreen } from "./TaskScreen";

/** The inspector stands beside the list from 1024 px; narrower, the task opens as its own screen. */
const WIDE = "(min-width: 64rem)";
function onWidth(change: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
const useWide = () => useSyncExternalStore(onWidth, () => window.matchMedia(WIDE).matches, () => true);

/**
 * «Входящие» (05-app.md, Relay): the list of tasks with tabs by state and source; one task (`?task=`) in the inspector beside
 * it (a phone opens it as a screen); the task of a signal a case cites (`?signal=`) opens the same way.
 */
export function Inbox({ lang, url, publicKey, state, source, task, signal }: {
  lang: Lang; url: string; publicKey: string; state: TaskState; source?: InboxSource; task?: string; signal?: string;
}) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const wide = useWide();
  const title = ru ? "Входящие" : "Inbox";
  if (session === undefined) return <><PageHeader title={title} /><p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (!session) return <><PageHeader title={title} />
    <SignInPrompt lang={lang} what={title} next={signal ? `/inbox?signal=${signal}` : inboxPath({ state, source, task })} /></>;
  if (signal) return <SignalTask key={`${session.user.id}:${signal}`} signal={signal} token={session.access_token} lang={lang} />;
  const back = { href: href(inboxPath({ state, source }), lang), label: title };
  if (task && !wide) return <TaskScreen key={`${session.user.id}:${task}`} id={task} token={session.access_token} lang={lang} back={back} />;
  const list = <TaskList key={session.user.id} lang={lang} token={session.access_token} state={state} source={source} selected={task} keepScroll={wide} />;
  return <>
    <PageHeader title={title} />
    {task ? <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22.5rem]">
      {list}
      <aside aria-label={ru ? "Задача" : "Task"} className="lg:sticky lg:top-24">
        <TaskScreen key={`${session.user.id}:${task}`} id={task} token={session.access_token} lang={lang} back={back} panel />
      </aside>
    </div> : list}
  </>;
}

/**
 * A case cites a signal by its id; the signal belongs to one task, which opens here. A radar signal from before the move
 * that became no task (no rise of risk, ADR-047) opens read-only.
 */
function SignalTask({ signal, token, lang }: { signal: string; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const router = useRouter();
  const [found, setFound] = useState<{ task?: string; legacy?: LegacyAlert; error?: string }>();
  useEffect(() => {
    let live = true;
    ownerJson<{ task?: string; legacy?: LegacyAlert }>(`/api/tasks?signal=${signal}`, token).then(answer => {
      if (!live) return;
      // The task of the signal opens in «Входящие» like any other; the address keeps no signal.
      if (answer.task) router.replace(href(inboxPath({ task: answer.task }), lang));
      else setFound(answer);
    }, reason => { if (live) setFound({ error: reason instanceof Error ? reason.message : "unavailable" }); });
    return () => { live = false; };
  }, [signal, token, router, lang]);
  if (found?.legacy) return <LegacySignal alert={found.legacy} lang={lang} />;
  return <>
    <PageHeader title={ru ? "Сигнал" : "Signal"} back={{ href: href("/inbox", lang), label: ru ? "Входящие" : "Inbox" }} />
    <div aria-live="polite">
      {!found ? <p className="text-ink-soft">{ru ? "Ищем задачу сигнала…" : "Finding the signal's task…"}</p>
        : <Notice kind="warn" action={<ButtonLink size="sm" href={href("/inbox", lang)}>{ru ? "Во «Входящие»" : "To the inbox"}</ButtonLink>}>
          {found.error === "not_found" ? (ru ? "Сигнал не найден среди ваших." : "The signal is not among yours.") : taskError(found.error ?? "", ru)}
        </Notice>}
    </div>
  </>;
}

/** A radar signal from before the move, as the copy kept it in the journal: its facts, changes and states, read-only. */
function LegacySignal({ alert, lang }: { alert: LegacyAlert; lang: Lang }) {
  const ru = lang === "ru";
  const facts: [string, ReactNode][] = [
    [ru ? "Состояние" : "State", <>{LEGACY_STATUS_LABELS[alert.status][lang]}{alert.closeReason && <> · {alert.closeReason}</>}</>],
    ...(alert.wallet ? [[ru ? "Кошелёк" : "Wallet", <><span className="break-all font-mono" translate="no">{alert.wallet.address}</span> · {chainLabel(alert.wallet.chain)}</>] as [string, ReactNode]] : []),
    [ru ? "Пришёл" : "Received", <>{fmtDateTime(alert.createdAt, lang)}&nbsp;UTC</>],
    ...(alert.reportId ? [[ru ? "Отчёт" : "Report", <><a className="link inline-flex min-h-11 items-center" href={`${href("/account", lang)}?report=${alert.reportId}#saved-report`}>
      {ru ? "Отчёт на момент сигнала" : "Report at signal time"}</a></>] as [string, ReactNode]] : []),
    ...(alert.caseId ? [[ru ? "Кейс" : "Case", <><a className="link inline-flex min-h-11 items-center" href={href(`/cases/${alert.caseId}`, lang)}>{ru ? "Открыть кейс" : "Open the case"}</a></>] as [string, ReactNode]] : []),
  ];
  return <>
    <PageHeader title={ru ? "Сигнал радара до переноса" : "Radar signal before the move"} kicker={ru ? "Только для чтения" : "Read-only"}
      purpose={ru ? "Он пришёл до «Входящих» без роста риска, поэтому задачей не стал. При переносе сигнал сохранён в журнале как был; изменить его нельзя."
        : "It came before the inbox without a rise of risk, so it did not become a task. The move kept it in the journal as it was; it cannot be changed."}
      back={{ href: href("/inbox", lang), label: ru ? "Входящие" : "Inbox" }} />
    <div className="space-y-5">
      <section aria-labelledby="legacy-facts" className="rounded-md border border-rule bg-surface p-5">
        <h2 id="legacy-facts" className="type-h3">{ru ? "Сигнал" : "Signal"}</h2>
        <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
          {facts.map(([label, value]) => <div key={label} className="contents">
            <dt className="text-sm text-ink-soft">{label}</dt><dd className="min-w-0 break-words">{value}</dd>
          </div>)}
        </dl>
      </section>
      <section aria-labelledby="legacy-changes" className="space-y-2 rounded-md border border-rule bg-surface p-5">
        <h2 id="legacy-changes" className="type-h3">{ru ? "Что изменилось" : "What changed"}</h2>
        <ul className="space-y-1 text-sm">{legacyLines(alert, lang).map(line => <li key={line} className="break-words">{line}</li>)}</ul>
        {alert.transactions.length > 0 && <Disclosure summary={ru ? "Новые транзакции" : "New transactions"} count={alert.transactions.length}>
          <ul className="space-y-1 text-sm">{alert.transactions.map(txId => <li key={txId}>
            <a className="link inline-flex min-h-11 items-center break-all font-mono" target="_blank" rel="noreferrer" translate="no"
              href={transactionUrl({ txId, asset: alert.wallet?.chain === "bitcoin" ? "BTC" : "USDT" })}>{txId}</a>
          </li>)}</ul>
        </Disclosure>}
      </section>
      {alert.history.length > 0 && <section aria-labelledby="legacy-history" className="space-y-2 rounded-md border border-rule bg-surface p-5">
        <h2 id="legacy-history" className="type-h3">{ru ? "Смена состояний" : "State changes"}</h2>
        <p className="text-sm text-ink-soft">{ru ? "Кто менял состояние, прежний выпуск сайта не записывал." : "The previous release did not record who changed the state."}</p>
        <ol className="divide-y divide-rule text-sm">{alert.history.map(item => <li key={item.revision} className="py-2">
          <p>{LEGACY_STATUS_LABELS[item.from][lang]} → {LEGACY_STATUS_LABELS[item.to][lang]} · {fmtDateTime(item.changedAt, lang)}&nbsp;UTC</p>
          {item.reason && <p className="break-words">{ru ? "Причина" : "Reason"}: {item.reason}</p>}
        </li>)}</ol>
      </section>}
    </div>
  </>;
}
