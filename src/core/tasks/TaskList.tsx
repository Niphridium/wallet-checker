"use client";

import Link from "next/link";
import { Activity, Bell, Check, ChevronRight, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { Tabs } from "@/components/ui/Tabs";
import { PRIORITY_LABELS, type Priority } from "@/core/codes";
import { MARKET_TASK_LABEL } from "@/core/kinds/market";
import { SIGNAL_KIND_LABELS, SIGNAL_KINDS } from "@/core/signals/model";
import { ownerJson } from "@/lib/api/client";
import { chainLabel } from "@/lib/chains/chain";
import { href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { inboxPath, type InboxSource } from "./inbox";
import { KIND_LABELS, REVIEWED, STATE_LABELS, TASK_STATES, taskError, taskMarket, taskOverdue, taskPath, taskTitle, taskWallet,
  type Task, type TaskPage, type TaskState, type TaskView } from "./model";

/**
 * The one list of tasks (05-app.md, simplification У2): «Входящие» shows every task, or the tasks of one source (`?source=`):
 * the radar, the market or the owner's own. Tabs filter by state; a row opens its task in the inspector of «Входящие».
 * Filtered by the radar, an open task of signals below high also has «Просмотрено» (wave R2): the task route closes it with
 * the code `reviewed` and no reason. A high task says it needs a decision with a reason instead. Pages that change a task send
 * the window event `tasks-changed`, which reloads the list and the counter of the top bar.
 */
export type TaskListView = "inbox" | "radar";

type Origin = InboxSource | "notice";
/** Where a task came from: the radar's signals, the market's situations, the owner's own task or a notice of the site. */
export function taskOrigin(task: Pick<Task, "kind" | "source">): Origin {
  return task.kind === "todo" ? "task" : task.kind === "notice" ? "notice" : task.source === "market" ? "market" : "radar";
}
const ORIGINS: Record<Origin, { tone: "rose" | "blue" | "lilac" | "sun"; label: Record<Lang, string>; icon: ReactNode }> = {
  radar: { tone: "rose", label: { ru: "Радар", en: "Radar" }, icon: <Activity aria-hidden /> },
  market: { tone: "blue", label: { ru: "Рынок", en: "Market" }, icon: <TrendingUp aria-hidden /> },
  task: { tone: "lilac", label: { ru: "Задача", en: "Task" }, icon: <Check aria-hidden /> },
  notice: { tone: "sun", label: { ru: "Уведомление", en: "Notice" }, icon: <Bell aria-hidden /> },
};

/** The source pill of a task: Радар, Рынок, Задача or Уведомление. */
export function TaskOriginBadge({ task, lang }: { task: Pick<Task, "kind" | "source">; lang: Lang }) {
  const origin = ORIGINS[taskOrigin(task)];
  return <Badge tone={origin.tone} icon={origin.icon}>{origin.label[lang]}</Badge>;
}

/** Priority as a pill: high is black with «!», the others gray. */
export function PriorityBadge({ priority, lang }: { priority: Priority; lang: Lang }) {
  return priority === "high" ? <Badge tone="ink" icon={<span aria-hidden className="font-extrabold">!</span>}>{PRIORITY_LABELS.high[lang]}</Badge>
    : <Badge>{PRIORITY_LABELS[priority][lang]}</Badge>;
}

const DAY = 86_400_000;
const valid = (iso: string) => Number.isFinite(Date.parse(iso));
/** A UTC date as the workspace prints it: «15.12.2026», or «15.12» without the year; in English «15 Dec 2026». */
export function utcDate(iso: string, lang: Lang, year = true) {
  if (!valid(iso)) return "—";
  const date = new Date(iso);
  if (lang === "en") return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(year && { year: "numeric" }), timeZone: "UTC" });
  const [y, m, d] = date.toISOString().slice(0, 10).split("-");
  return year ? `${d}.${m}.${y}` : `${d}.${m}`;
}
/** «сегодня 09:12», «вчера 18:40», otherwise the date; UTC, like every time on the site. */
export function utcWhen(iso: string, lang: Lang, now = Date.now()) {
  if (!valid(iso)) return "—";
  const days = Math.floor(Date.parse(iso) / DAY) - Math.floor(now / DAY);
  const time = new Date(iso).toISOString().slice(11, 16);
  if (days === 0) return `${lang === "ru" ? "сегодня" : "today"} ${time}`;
  if (days === -1) return `${lang === "ru" ? "вчера" : "yesterday"} ${time}`;
  return utcDate(iso, lang);
}
/** A UTC date with its time, as tables and the journal print it: «15.12.2026 18:40», with seconds «15.12.2026 18:40:05». */
export function utcMinute(iso: string, lang: Lang, seconds = false) {
  return valid(iso) ? `${utcDate(iso, lang)} ${new Date(iso).toISOString().slice(11, seconds ? 19 : 16)}` : "—";
}
/** An address shortened to its first 6 and last 4 characters, as lists print it. */
export const shortAddress = (address: string) => address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;

/** What a row says: the title, and under it the subject — the wallet, the pair and day, the case. */
export type TaskLine = { title: string; subject?: ReactNode };
export function taskLine(task: Task, lang: Lang): TaskLine {
  const ru = lang === "ru";
  const wallet = taskWallet(task);
  if (wallet) {
    const kind = SIGNAL_KINDS.find(value => task.title.startsWith(value + " · "));
    return { title: kind ? SIGNAL_KIND_LABELS[kind][lang] : KIND_LABELS.triage[lang], subject: <>{chainLabel(wallet.chain)} · <span className="font-mono" translate="no">
      {shortAddress(wallet.address)}</span>{task.signal_count > 1 && <> · {ru ? "сигналов" : "signals"}: {task.signal_count}</>}</> };
  }
  const market = taskMarket(task);
  if (market) return { title: `${MARKET_TASK_LABEL[lang]}: ${market.symbol}`, subject: <>{ru ? "за" : "on"} {utcDate(market.day, lang)}
    {" · "}{ru ? "ситуаций" : "situations"}: {task.signal_count}</> };
  if (task.kind === "todo") return { title: task.title, subject: task.case_id ? (ru ? "связана с кейсом" : "linked to a case") : (ru ? "своя задача" : "own task") };
  return { title: taskTitle(task, lang), subject: ru ? "уведомление сайта" : "site notice" };
}

/** When a row happened: the last signal of a triage task, the deadline of an own task, the day a notice came. */
function TaskWhen({ task, lang }: { task: Task; lang: Lang }) {
  const ru = lang === "ru";
  if (task.kind === "todo" && task.due_at && task.state !== "done") return taskOverdue(task)
    ? <span className="font-bold text-warn-text">{ru ? "просрочено" : "overdue"} {utcDate(task.due_at, lang)}</span>
    : <>{ru ? "срок" : "due"} {utcDate(task.due_at, lang)}</>;
  return <>{utcWhen(task.kind === "triage" ? task.updated_at : task.created_at, lang)}</>;
}

/** Columns of the wide table: source, what happened, when, priority, «Открыть». Narrower, each row is a card. */
const COLUMNS: Record<TaskListView, string> = {
  inbox: "@2xl:grid-cols-[7rem_minmax(0,1fr)_7.25rem_6.75rem_5.5rem]",
  // The radar's list closes a weak signal from its row: the last column holds «Просмотрено».
  radar: "@2xl:grid-cols-[7rem_minmax(0,1fr)_7.25rem_6.75rem_8.5rem]",
};
/** The line between rows of a wide table, as long as the line under its heads; a row's hover and selection reach a little past it. */
export const ROW_RULE = "@2xl:before:absolute @2xl:before:inset-x-3 @2xl:before:top-0 @2xl:before:border-t @2xl:before:border-rule @2xl:first:before:hidden";

/** The column heads above the rows of a wide list (the rows say the same to a reader on their own). */
export function TaskHead({ lang, view = "inbox" }: { lang: Lang; view?: TaskListView }) {
  const ru = lang === "ru";
  return <div aria-hidden className={`hidden gap-x-4 border-b border-rule pb-2.5 @2xl:grid ${COLUMNS[view]}`}>
    {[ru ? "Источник" : "Source", ru ? "Что случилось" : "What happened", ru ? "Когда (UTC)" : "When (UTC)", ru ? "Важность" : "Priority"]
      .map(label => <span key={label} className="type-kicker">{label}</span>)}
  </div>;
}

/**
 * One row of the list; the whole row opens the task. The title of an own task is the owner's text and is printed as text
 * (core test 11). `line` lets a page that knows more (the radar's names and scores, a case title) say it.
 */
export function TaskRow({ task, lang, view = "inbox", review, busy, href: target, selected, keepScroll, line }: {
  task: Task; lang: Lang; view?: TaskListView; review?: (task: Task) => void; busy?: boolean; href?: string; selected?: boolean; keepScroll?: boolean;
  line?: TaskLine;
}) {
  const ru = lang === "ru";
  const shown = line ?? taskLine(task, lang);
  const radarOpen = view === "radar" && review && task.kind === "triage" && task.source === "monitor" && task.state !== "done";
  // A sanctions or frozen-list match, or any other high signal, needs a decision code and a reason (the database refuses too).
  const reviewable = radarOpen && task.max_severity !== "high";
  return <li className={`group relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-card border border-rule bg-surface p-4 shadow-card
    @2xl:-mx-3 @2xl:gap-x-4 @2xl:rounded-md @2xl:border-0 @2xl:px-3 @2xl:py-3.5 ${ROW_RULE} ${COLUMNS[view]}
    ${selected ? "@2xl:bg-surface-2 @2xl:shadow-[inset_3px_0_0_var(--ink)]" : "@2xl:shadow-none"}`}>
    <span className="col-start-1 row-start-1 flex"><TaskOriginBadge task={task} lang={lang} /></span>
    <div className="col-span-3 row-start-2 min-w-0 @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-1">
      <Link href={target ?? href(taskPath(task.id), lang)} aria-current={selected ? "true" : undefined} scroll={!keepScroll}
        className="type-h3 wrap-anywhere text-ink after:absolute after:inset-0 after:rounded-card group-hover:underline @2xl:after:rounded-md">{shown.title}</Link>
      {shown.subject && <p className="type-small mt-0.5 wrap-anywhere text-ink-soft">{shown.subject}</p>}
      {radarOpen && !reviewable && <p className="type-small mt-0.5 font-bold">{ru ? "Сильный сигнал: нужно решение с причиной" : "Strong signal: needs a decision with a reason"}</p>}
    </div>
    <span className="type-meta col-start-2 row-start-1 min-w-0 text-ink-soft @2xl:col-start-3 @2xl:text-ink"><TaskWhen task={task} lang={lang} /></span>
    <span className="col-start-3 row-start-1 flex justify-self-end @2xl:col-start-4 @2xl:justify-self-start"><PriorityBadge priority={task.priority} lang={lang} /></span>
    <div className={`col-span-3 row-start-3 items-center justify-between gap-2 @2xl:col-span-1 @2xl:col-start-5 @2xl:row-start-1 @2xl:flex @2xl:justify-end ${reviewable ? "flex" : "hidden"}`}>
      {reviewable && <Button size="sm" className="relative z-10" loading={busy} loadingLabel={ru ? "Закрываем…" : "Closing…"} onClick={() => review(task)}
        aria-label={`${ru ? "Просмотрено" : "Reviewed"}: ${shown.title}`}>{ru ? "Просмотрено" : "Reviewed"}</Button>}
      <span aria-hidden className="hidden items-center gap-0.5 text-sm font-bold @2xl:inline-flex">{ru ? "Открыть" : "Open"}<ChevronRight className="size-4" /></span>
    </div>
  </li>;
}

type Loaded = { rows: Task[]; counts?: TaskPage["counts"]; next: string | null; state: "loading" | "ready" | "more" | "error"; error: string };
/** Pages read at most for one load when the filter is applied here (the market): five pages of 30. */
const PAGES = 5;

/**
 * The list for a signed-in owner: tabs by state and source, 30 rows a page, newest first. `selected` is the task in the inspector;
 * `keepScroll` when the task opens beside the list, so the page does not jump to the top.
 */
export function TaskList({ lang, token, state, source, selected, keepScroll }: {
  lang: Lang; token: string; state: TaskState; source?: InboxSource; selected?: string; keepScroll?: boolean;
}) {
  const ru = lang === "ru";
  const view: TaskListView = source === "radar" ? "radar" : "inbox";
  const [loaded, setLoaded] = useState<Loaded>({ rows: [], next: null, state: "loading", error: "" });
  const [closing, setClosing] = useState<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  // The route filters the radar (source=monitor) and own tasks (kind=todo); market tasks are the triage tasks whose source is the market.
  const page = useCallback(async (cursor?: string) => {
    const read = (from?: string) => ownerJson<TaskPage>(`/api/tasks?${new URLSearchParams({ state, ...(source === "radar" && { source: "monitor" }),
      ...(source === "task" && { kind: "todo" }), ...(source === "market" && { kind: "triage" }), ...(from && { cursor: from }) })}`, token);
    let answer = await read(cursor);
    if (source !== "market") return answer;
    let rows = answer.rows.filter(task => task.source === "market");
    for (let more = 1; more < PAGES && answer.next && rows.length < 10; more++) {
      answer = await read(answer.next);
      rows = [...rows, ...answer.rows.filter(task => task.source === "market")];
    }
    return { ...answer, rows };
  }, [source, state, token]);
  const load = useCallback(() => page().then(first => setLoaded({ rows: first.rows, counts: first.counts, next: first.next, state: "ready", error: "" }),
    reason => setLoaded(before => ({ ...before, state: "error", error: reason instanceof Error ? reason.message : "unavailable" }))), [page]);
  useEffect(() => {
    void load();
    const changed = () => { void load(); };
    window.addEventListener("tasks-changed", changed);
    return () => window.removeEventListener("tasks-changed", changed);
  }, [load]);
  /** «Просмотрено»: the close of the task route with the code `reviewed`; a stale revision reloads the list. */
  function review(task: Task) {
    setClosing(before => new Set(before).add(task.id));
    setSaid(null);
    ownerJson<TaskView>(`/api/tasks/${task.id}`, token, { method: "POST", json: { action: "close", rev: task.rev, disposition: REVIEWED } })
      .then(() => setSaid({ kind: "info", text: ru ? "Просмотрено: задача закрыта и перешла во вкладку «Закрытые». Её можно открыть снова."
        : "Reviewed: the task is closed and moved to «Closed». It can be reopened." }),
      reason => setSaid({ kind: "error", text: taskError(reason instanceof Error ? reason.message : "unavailable", ru) }))
      .finally(() => {
        setClosing(before => { const after = new Set(before); after.delete(task.id); return after; });
        window.dispatchEvent(new Event("tasks-changed"));
      });
  }
  function more() {
    const cursor = loaded.next;
    if (!cursor || loaded.state === "more") return;
    setLoaded(before => ({ ...before, state: "more" }));
    page(cursor).then(added => setLoaded(before => ({ ...before, rows: [...before.rows, ...added.rows], counts: added.counts, next: added.next, state: "ready" })),
      reason => setLoaded(before => ({ ...before, state: "error", error: reason instanceof Error ? reason.message : "unavailable" })));
  }
  // Counts are exact for every task and for the radar; filtered here, they would count other sources too, so they are not shown.
  const counted = source === undefined || source === "radar";
  const empty = source === "market" ? (ru ? "Ситуаций рынка здесь нет. Они приходят из файлов, загруженных в «Рынок»." : "No market situations here. They come from files uploaded to Market.")
    : source === "task" ? (ru ? "Своих задач здесь нет. Свою задачу создают из любой задачи: «Ещё» → «Своя задача»." : "No own tasks here. Create one from any task: More → Own task.")
      : state === "open" ? (view === "radar"
        ? (ru ? "Новых сигналов нет. Когда риск адреса на радаре вырастет, здесь появится задача с его сигналами." : "No new signals. When the risk of a radar address rises, a task with its signals appears here.")
        : (ru ? "Новых задач нет. Сюда приходят сигналы радара, сгруппированные по кошельку, ситуации рынка по паре и дню, ваши задачи и уведомления сайта."
          : "No new tasks. Radar signals grouped by wallet, market situations by pair and day, your own tasks and the site's notices arrive here."))
        : state === "in_work" ? (ru ? "В работе ничего нет. Задача попадает сюда, когда вы берёте её в работу или открываете из неё кейс."
          : "Nothing in work. A task comes here when you start it or open a case from it.")
          : (ru ? "Закрытых задач нет. Закрытая задача хранит код и причину; её можно открыть снова." : "No closed tasks. A closed task keeps its code and reason and can be reopened.");
  const sources: { id: InboxSource | "all"; label: string }[] = [{ id: "all", label: ru ? "Все" : "All" }, { id: "radar", label: ru ? "Радар" : "Radar" },
    { id: "market", label: ru ? "Рынок" : "Market" }, { id: "task", label: ru ? "Свои задачи" : "Own tasks" }];
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      <Tabs label={ru ? "Состояние задач" : "Task state"} current={state} items={TASK_STATES.map(id => ({
        id, label: STATE_LABELS[id][lang], href: href(inboxPath({ state: id, source }), lang), count: counted ? loaded.counts?.[id] : undefined }))} />
      <Tabs label={ru ? "Источник" : "Source"} current={source ?? "all"} items={sources.map(item => ({
        id: item.id, label: item.label, href: href(inboxPath({ state, source: item.id === "all" ? undefined : item.id }), lang) }))} />
    </div>
    <div aria-live="polite" className="space-y-3 empty:hidden">
      {said && <Notice kind={said.kind}>{said.text}</Notice>}
      {loaded.state === "loading" && <p className="text-sm text-ink-soft">{ru ? "Загружаем задачи…" : "Loading tasks…"}</p>}
      {loaded.state === "error" && <Notice kind="error" action={<Button size="sm" onClick={() => { setLoaded(before => ({ ...before, state: "loading" })); void load(); }}>
        {ru ? "Повторить" : "Retry"}</Button>}>{taskError(loaded.error, ru)}</Notice>}
    </div>
    {loaded.state !== "loading" && loaded.state !== "error" && (loaded.rows.length
      ? <div className="@container">
        <div className="@2xl:rounded-card @2xl:border @2xl:border-rule @2xl:bg-surface @2xl:px-6 @2xl:pt-4 @2xl:pb-2 @2xl:shadow-card">
          <TaskHead lang={lang} view={view} />
          <ol className="grid gap-2.5 @2xl:gap-0" aria-label={STATE_LABELS[state][lang]}>
            {loaded.rows.map(task => <TaskRow key={task.id} task={task} lang={lang} view={view} review={view === "radar" ? review : undefined}
              busy={closing.has(task.id)} selected={task.id === selected} keepScroll={keepScroll} href={href(inboxPath({ state, source, task: task.id }), lang)} />)}
          </ol>
        </div>
      </div>
      : <EmptyState title={STATE_LABELS[state][lang]} text={empty} />)}
    {loaded.next && <Button size="sm" loading={loaded.state === "more"} loadingLabel={ru ? "Загружаем…" : "Loading…"} onClick={more}>
      {ru ? "Показать ещё" : "Show more"}</Button>}
  </div>;
}

/** The list behind the owner's session, for a page outside «Входящие» that shows the radar's tasks. */
export function SignedTaskList({ lang, url, publicKey, view, state }: { lang: Lang; url: string; publicKey: string; view: TaskListView; state: TaskState }) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const source = view === "radar" ? "radar" : undefined;
  if (session === undefined) return <p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) return <SignInPrompt lang={lang} what={view === "radar" ? (ru ? "Сигналы радара" : "Radar signals") : (ru ? "Входящие" : "Inbox")}
    next={inboxPath({ state, source })} />;
  return <TaskList key={session.user.id} lang={lang} token={session.access_token} state={state} source={source} />;
}
