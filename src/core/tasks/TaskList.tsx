"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { Tabs } from "@/components/ui/Tabs";
import { PRIORITY_LABELS } from "@/core/codes";
import { ownerJson } from "@/lib/api/client";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { KIND_LABELS, REVIEWED, STATE_LABELS, TASK_STATES, taskError, taskOverdue, taskPath, taskTitle, type Task, type TaskPage,
  type TaskState, type TaskView } from "./model";

/**
 * The one list of tasks (05-app.md, simplification У2) in its two views: «Входящие» shows every task, the radar tab
 * «Сигналы» the tasks of the radar (`source=monitor`). Tabs filter by state; a row opens its task in «Входящие». In the
 * radar's view an open task of signals below high also has «Просмотрено» (wave R2): the task route closes it with the code
 * `reviewed` and no reason. A high task says it needs a decision with a reason instead. Pages that change a task send the
 * window event `tasks-changed`, which reloads the list and the counter of the top bar.
 */
export type TaskListView = "inbox" | "radar";

export function taskListPath(view: TaskListView, state: TaskState) {
  const query = new URLSearchParams(view === "radar" ? { view: "signals" } : {});
  if (state !== "open") query.set("state", state);
  return `${view === "radar" ? "/radar" : "/inbox"}${query.size ? `?${query}` : ""}`;
}

type Loaded = { rows: Task[]; counts?: TaskPage["counts"]; next: string | null; state: "loading" | "ready" | "more" | "error"; error: string };

/** One row of the list; the title of an own task is the owner's text and is printed as text (core test 11). */
export function TaskRow({ task, lang, view = "inbox", review, busy }: {
  task: Task; lang: Lang; view?: TaskListView; review?: (task: Task) => void; busy?: boolean;
}) {
  const ru = lang === "ru";
  const late = taskOverdue(task);
  const title = taskTitle(task, lang);
  const radarOpen = view === "radar" && review && task.kind === "triage" && task.source === "monitor" && task.state !== "done";
  // A sanctions or frozen-list match, or any other high signal, needs a decision code and a reason (the database refuses too).
  const reviewable = radarOpen && task.max_severity !== "high";
  const meta = [KIND_LABELS[task.kind][lang], `${ru ? "важность" : "priority"} ${PRIORITY_LABELS[task.priority][lang].toLowerCase()}`,
    task.kind === "triage" ? `${ru ? "сигналов" : "signals"} ${task.signal_count}` : "",
    task.due_at && task.state !== "done" ? `${ru ? "срок" : "due"} ${fmtDateTime(task.due_at, lang)}\u00a0UTC` : "",
    `${ru ? "изменена" : "changed"} ${fmtDateTime(task.updated_at, lang)}\u00a0UTC`].filter(Boolean);
  return <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3">
    {/* With two actions the text keeps at least 16rem: on a phone the actions go below it. */}
    <div className={`min-w-0 ${radarOpen ? "grow basis-64" : "flex-1"}`}>
      <p className="break-words font-medium">{title}</p>
      <p className="text-sm text-ink-soft">{meta.join(" · ")}</p>
      {(late || task.repeat || task.priority === "high") && <p className="mt-1 flex flex-wrap gap-2">
        {task.priority === "high" && task.state !== "done" && <Badge tone="danger">{ru ? "Высокая важность" : "High priority"}</Badge>}
        {late && <Badge tone="warn">{ru ? "Просрочено" : "Overdue"}</Badge>}
        {task.repeat && <Badge tone="brand">{ru ? "Повтор: кейс уже был" : "Repeat: the case existed"}</Badge>}
      </p>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {reviewable && <Button size="sm" loading={busy} loadingLabel={ru ? "Закрываем…" : "Closing…"} onClick={() => review(task)}
        aria-label={`${ru ? "Просмотрено" : "Reviewed"}: ${title}`}>{ru ? "Просмотрено" : "Reviewed"}</Button>}
      {radarOpen && !reviewable && <p className="text-sm text-ink-soft">{ru ? "Сильный сигнал: нужно решение с причиной" : "Strong signal: needs a decision with a reason"}</p>}
      <ButtonLink size="sm" variant={reviewable ? "quiet" : "secondary"} href={href(taskPath(task.id, view === "radar"), lang)}
        aria-label={`${ru ? "Открыть" : "Open"}: ${title}`}>{ru ? "Открыть" : "Open"}</ButtonLink>
    </div>
  </li>;
}

/** The list for a signed-in owner: tabs by state with their counts, 30 rows a page, newest first. */
export function TaskList({ lang, token, view, state }: { lang: Lang; token: string; view: TaskListView; state: TaskState }) {
  const ru = lang === "ru";
  const [loaded, setLoaded] = useState<Loaded>({ rows: [], next: null, state: "loading", error: "" });
  const [closing, setClosing] = useState<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const page = useCallback((cursor?: string) => ownerJson<TaskPage>(`/api/tasks?${new URLSearchParams({
    state, ...(view === "radar" && { source: "monitor" }), ...(cursor && { cursor }) })}`, token), [state, token, view]);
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
  const empty = state === "open" ? (view === "radar"
    ? (ru ? "Новых сигналов нет. Когда риск адреса на радаре вырастет, здесь появится задача с его сигналами." : "No new signals. When the risk of a radar address rises, a task with its signals appears here.")
    : (ru ? "Новых задач нет. Сюда приходят сигналы радара, сгруппированные по кошельку, ситуации рынка по паре и дню, ваши задачи и уведомления сайта."
      : "No new tasks. Radar signals grouped by wallet, market situations by pair and day, your own tasks and the site's notices arrive here."))
    : state === "in_work" ? (ru ? "В работе ничего нет. Задача попадает сюда, когда вы берёте её в работу или открываете из неё кейс."
      : "Nothing in work. A task comes here when you start it or open a case from it.")
      : (ru ? "Закрытых задач нет. Закрытая задача хранит код и причину; её можно открыть снова." : "No closed tasks. A closed task keeps its code and reason and can be reopened.");
  return <div className="space-y-4">
    <Tabs label={ru ? "Состояние задач" : "Task state"} current={state} items={TASK_STATES.map(id => ({
      id, label: STATE_LABELS[id][lang], href: href(taskListPath(view, id), lang), count: loaded.counts?.[id] }))} />
    <div aria-live="polite" className="space-y-3 empty:hidden">
      {said && <Notice kind={said.kind}>{said.text}</Notice>}
      {loaded.state === "loading" && <p className="text-sm text-ink-soft">{ru ? "Загружаем задачи…" : "Loading tasks…"}</p>}
      {loaded.state === "error" && <Notice kind="error" action={<Button size="sm" onClick={() => { setLoaded(before => ({ ...before, state: "loading" })); void load(); }}>
        {ru ? "Повторить" : "Retry"}</Button>}>{taskError(loaded.error, ru)}</Notice>}
    </div>
    {loaded.state !== "loading" && loaded.state !== "error" && (loaded.rows.length
      ? <ol className="divide-y divide-rule rounded-md border border-rule bg-surface px-4 sm:px-5" aria-label={STATE_LABELS[state][lang]}>
        {loaded.rows.map(task => <TaskRow key={task.id} task={task} lang={lang} view={view} review={view === "radar" ? review : undefined}
          busy={closing.has(task.id)} />)}
      </ol>
      : <EmptyState title={STATE_LABELS[state][lang]} text={empty} />)}
    {loaded.next && <Button size="sm" loading={loaded.state === "more"} loadingLabel={ru ? "Загружаем…" : "Loading…"} onClick={more}>
      {ru ? "Показать ещё" : "Show more"}</Button>}
  </div>;
}

/** The list behind the owner's session: the radar tab «Сигналы» uses it as it is. */
export function SignedTaskList({ lang, url, publicKey, view, state }: { lang: Lang; url: string; publicKey: string; view: TaskListView; state: TaskState }) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  if (session === undefined) return <p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) return <SignInPrompt lang={lang} what={view === "radar" ? (ru ? "Сигналы радара" : "Radar signals") : (ru ? "Входящие" : "Inbox")}
    next={taskListPath(view, state)} />;
  return <TaskList key={session.user.id} lang={lang} token={session.access_token} view={view} state={state} />;
}
