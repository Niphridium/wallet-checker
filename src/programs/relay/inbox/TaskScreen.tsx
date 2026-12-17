"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, ButtonLink, buttonClass } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { ACTION_LABELS, ACTOR_LABELS } from "@/core/audit/model";
import { DISPOSITION_LABELS, PRIORITIES, PRIORITY_LABELS, reasonFits, type Priority } from "@/core/codes";
import { readSignal, signalHeading, signalLines, signalSource, type ShownSignal } from "@/core/signals/model";
import {
  COMMENT_MAX, KIND_LABELS, noticeText, priorityReason, STATE_ONE, TASK_CLOSE_CODES, TODO_TITLE_MAX, taskDispositionText,
  taskError, taskMarket, taskOverdue, taskPath, taskWallet, type TaskHistoryRow, type TaskView,
} from "@/core/tasks/model";
import { PriorityBadge, TaskOriginBadge, taskLine } from "@/core/tasks/TaskList";
import { ownerJson } from "@/lib/api/client";
import { chainLabel } from "@/lib/chains/chain";
import type { CaseListItem } from "@/lib/cases/model";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { detailLines } from "@/programs/relay/audit/AuditJournal";

/**
 * One task (05-app.md, Relay → «Задача»): one main action («В кейс», «Открыть кейс», «Прочитано» or «Открыть снова»), the rest
 * in «Ещё» with «Закрыть задачу…» last (a code and a reason in the dialog confirm it). The facts of its signals and why it has
 * its priority sit in Disclosure. Every action sends the revision the page read: a task changed in another tab answers 409 and
 * the page reloads it (core test 18).
 */
type Form = "close" | "reopen" | "case" | "priority" | "due" | "todo";

const dayUtc = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** The facts of one signal; its texts are printed as text, never as markup (core test 11). */
export function SignalFacts({ signal, lang }: { signal: ShownSignal; lang: Lang }) {
  const ru = lang === "ru";
  const envelope = signal.envelope;
  const source = envelope && signalSource(envelope, lang);
  return <li className="space-y-1 py-3">
    <p className="font-medium">{signalHeading(envelope, lang)}
      <span className="font-normal text-ink-soft"> · {fmtDateTime(signal.received_at, lang, true)}&nbsp;UTC</span></p>
    {envelope ? <ul className="space-y-1 text-sm">
      {signalLines(envelope, lang).map((line, index) => <li key={index} className="break-words">{line}</li>)}
    </ul> : <p className="text-sm text-ink-soft">{ru ? "Текст сигнала сохранён как есть; эта страница его не разбирает." : "The signal text is kept as it is; this page does not read it."}</p>}
    {source && <p className="text-sm"><a className="link inline-flex min-h-11 items-center" href={href(source.path, lang)}>{source.label}</a></p>}
    <p className="break-all font-mono text-xs text-ink-soft" translate="no">{signal.id} · SHA-256 {signal.sha256}</p>
  </li>;
}

/** The rows of a task's journal: the owner's title, reason and comments are printed as text, never as markup (core test 11). */
export function TaskJournalRows({ rows, lang }: { rows: TaskHistoryRow[]; lang: Lang }) {
  const ru = lang === "ru";
  return <ol className="divide-y divide-rule">
    {rows.map(row => <li key={row.seq} className="py-3">
      <p className="font-medium">{ACTION_LABELS[row.action]?.[lang] ?? row.action}</p>
      <p className="text-sm text-ink-soft">{fmtDateTime(row.at, lang, true)}&nbsp;UTC · {ACTOR_LABELS[row.actor_kind][lang]} · {ru ? "строка" : "row"} {row.seq}</p>
      {detailLines(row, lang).map((line, index) => <p key={index} className="whitespace-pre-wrap break-words text-sm">{line}</p>)}
    </li>)}
  </ol>;
}

/**
 * One task: `panel` in the inspector beside the list of «Входящие» (its title is an h2), otherwise its own screen (a phone).
 * `back` is the list it was opened from.
 */
export function TaskScreen({ id, token, lang, back, panel = false }: { id: string; token: string; lang: Lang; back: { href: string; label: string }; panel?: boolean }) {
  const ru = lang === "ru";
  const router = useRouter();
  const [view, setView] = useState<TaskView | null>();
  const [readError, setReadError] = useState("");
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<{ kind: "info" | "error"; text: string }>();
  const [form, setForm] = useState<Form>();
  const [formError, setFormError] = useState("");
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [due, setDue] = useState("");
  const [title, setTitle] = useState("");
  const [comment, setComment] = useState("");
  const [target, setTarget] = useState<"new" | "existing">("new");
  const [cases, setCases] = useState<CaseListItem[] | null>();
  const [caseId, setCaseId] = useState("");
  const [newCase, setNewCase] = useState("");

  const load = useCallback(() => ownerJson<TaskView>(`/api/tasks/${id}`, token).then(next => { setView(next); setReadError(""); },
    reason => {
      const code = reason instanceof Error ? reason.message : "unavailable";
      if (code === "not_found") setView(null);
      else setReadError(code);
    }), [id, token]);
  useEffect(() => { void load(); }, [load]);

  const hide = <Link href={back.href} scroll={false} aria-label={ru ? "К списку" : "Back to the list"} className={`${buttonClass("quiet", "icon")} -mt-1.5 -mr-2`}>
    <X aria-hidden className="size-5" /></Link>;
  /** A state without a task: in the inspector a card with the way back, otherwise a screen. */
  const bare = (title: string, body: ReactNode) => panel ? <section aria-labelledby="task-title" className="rounded-card border border-rule bg-surface p-5 shadow-card">
    <div className="flex items-start justify-between gap-3"><h2 id="task-title" className="type-h2">{title}</h2>{hide}</div>
    <div className="mt-3">{body}</div>
  </section> : <><PageHeader title={title} back={back} />{body}</>;
  if (view === undefined) return bare(ru ? "Задача" : "Task", <div aria-live="polite">{readError
    ? <Notice kind="error" action={<Button size="sm" onClick={() => { setReadError(""); void load(); }}>{ru ? "Повторить" : "Retry"}</Button>}>{taskError(readError, ru)}</Notice>
    : <p className="text-ink-soft">{ru ? "Загружаем задачу…" : "Loading the task…"}</p>}</div>);
  if (view === null) return bare(ru ? "Задача не найдена" : "Task not found",
    <Notice kind="warn">{ru ? "Такой задачи нет среди ваших. Возможно, ссылка неполная." : "There is no such task among yours. The link may be incomplete."}</Notice>);

  const task = view.task;
  const notice = task.kind === "notice";
  const live = task.state !== "done";
  const wallet = taskWallet(task);
  const market = taskMarket(task);
  // The short line of the list: the wallet, pair and day stand in the facts below, so the title stays one line.
  const line = taskLine(task, lang);
  const name = line.title;
  const signals = view.signals.map(readSignal);
  const late = taskOverdue(task);

  function changed() {
    window.dispatchEvent(new Event("tasks-changed"));
  }
  function failed(reason: unknown, inForm: boolean) {
    const code = reason instanceof Error ? reason.message : "unavailable";
    if (inForm && code !== "task_changed") setFormError(taskError(code, ru));
    else {
      setForm(undefined);
      setMessage({ kind: "error", text: taskError(code, ru) });
    }
    if (code === "task_changed" || code === "not_found") void load();
  }
  async function act(body: Record<string, unknown>, done: string, inForm = false) {
    setBusy(String(body.action));
    setMessage(undefined);
    try {
      const next = await ownerJson<TaskView>(`/api/tasks/${id}`, token, { method: "POST", json: body });
      setView(next);
      setForm(undefined);
      setMessage({ kind: "info", text: done });
      changed();
    } catch (reason) {
      failed(reason, inForm);
    } finally {
      setBusy(undefined);
    }
  }
  function open(next: Form) {
    setFormError("");
    setMessage(undefined);
    if (next === "close" || next === "reopen") { setCode(""); setReason(""); }
    if (next === "priority") setPriority(task.priority);
    if (next === "due") setDue(task.due_at && Date.parse(task.due_at) > Date.now() ? task.due_at.slice(0, 10) : dayUtc(7));
    if (next === "todo") setTitle("");
    if (next === "case") {
      setTarget("new");
      setCaseId("");
      // One name per attempt: a repeated request with it finds the case instead of opening a second one.
      setNewCase(crypto.randomUUID());
      if (cases === undefined) ownerJson<{ cases: CaseListItem[] }>("/api/cases", token)
        .then(list => setCases(list.cases.filter(item => !item.archived)), () => setCases(null));
    }
    setForm(next);
  }
  async function toCase() {
    if (target === "existing") {
      if (!caseId) return setFormError(ru ? "Выберите кейс." : "Choose a case.");
      return act({ action: "attach_case", rev: task.rev, caseId }, ru ? "Задача привязана к кейсу." : "The task is linked to the case.", true);
    }
    setBusy("open_case");
    try {
      const opened = await ownerJson<{ caseId: string }>(`/api/tasks/${id}`, token, { method: "POST", json: { action: "open_case", rev: task.rev, caseId: newCase, lang } });
      changed();
      router.push(href(`/cases/${opened.caseId}`, lang));
    } catch (reason) {
      failed(reason, true);
    } finally {
      setBusy(undefined);
    }
  }
  async function createTodo() {
    const text = title.trim();
    if (!text || [...text].length > TODO_TITLE_MAX) return setFormError(taskError("invalid_title", ru));
    setBusy("todo");
    try {
      const created = await ownerJson<{ id: string }>("/api/tasks", token, { method: "POST", json: { title: text, ...(task.case_id && { caseId: task.case_id }) } });
      changed();
      setForm(undefined);
      router.push(href(taskPath(created.id), lang));
    } catch (reason) {
      failed(reason, true);
    } finally {
      setBusy(undefined);
    }
  }
  function submitForm() {
    setFormError("");
    if (form === "close") {
      if (!code) return setFormError(taskError("invalid_disposition", ru));
      if (!reasonFits(reason)) return setFormError(taskError("invalid_reason", ru));
      return void act({ action: "close", rev: task.rev, disposition: code, reason: reason.trim() }, ru ? "Задача закрыта." : "The task is closed.", true);
    }
    if (form === "reopen") {
      if (!reasonFits(reason)) return setFormError(taskError("invalid_reason", ru));
      return void act({ action: "reopen", rev: task.rev, reason: reason.trim() }, ru ? "Задача снова в работе." : "The task is back in work.", true);
    }
    if (form === "priority") return void act({ action: "priority", rev: task.rev, priority }, ru ? "Важность изменена." : "Priority changed.", true);
    if (form === "due") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return setFormError(taskError("invalid_due", ru));
      return void act({ action: "due", rev: task.rev, dueAt: `${due}T23:59:00Z` }, ru ? "Срок изменён." : "Deadline changed.", true);
    }
    if (form === "case") return void toCase();
    if (form === "todo") return void createTodo();
  }
  async function addComment() {
    const text = comment.trim();
    if (!text || [...text].length > COMMENT_MAX) return setMessage({ kind: "error", text: taskError("invalid_comment", ru) });
    setBusy("comment");
    setMessage(undefined);
    try {
      setView(await ownerJson<TaskView>(`/api/tasks/${id}`, token, { method: "POST", json: { action: "comment", text } }));
      setComment("");
      setMessage({ kind: "info", text: ru ? "Комментарий записан в журнал задачи." : "The comment is in the task journal." });
    } catch (reason) {
      failed(reason, false);
    } finally {
      setBusy(undefined);
    }
  }

  const primary = notice ? (live && <Button variant="primary" loading={busy === "acknowledge"} loadingLabel={ru ? "Отмечаем…" : "Saving…"}
    onClick={() => void act({ action: "acknowledge", rev: task.rev }, ru ? "Уведомление прочитано." : "Notice acknowledged.")}>{ru ? "Прочитано" : "Acknowledge"}</Button>)
    : task.case_id ? <ButtonLink variant="primary" href={href(`/cases/${task.case_id}`, lang)}>{ru ? "Открыть кейс" : "Open case"}</ButtonLink>
      : live ? <Button variant="primary" onClick={() => open("case")}>{ru ? "В кейс" : "To a case"}</Button>
        : <Button variant="primary" onClick={() => open("reopen")}>{ru ? "Открыть снова" : "Reopen"}</Button>;
  // Closing is last: its dialog asks for the code and the reason, which is the confirmation.
  const more = <MoreMenu label={ru ? "Ещё" : "More"}>
    {task.state === "open" && !notice && <Button variant="quiet" size="sm" onClick={() => void act({ action: "start", rev: task.rev }, ru ? "Задача в работе." : "The task is in work.")}>
      {ru ? "Взять в работу" : "Start"}</Button>}
    {task.state === "in_work" && <Button variant="quiet" size="sm" onClick={() => void act({ action: "release", rev: task.rev }, ru ? "Задача вернулась в «Новые»." : "The task is back in New.")}>
      {ru ? "Вернуть в очередь" : "Release"}</Button>}
    {live && !notice && <Button variant="quiet" size="sm" onClick={() => open("priority")}>{ru ? "Изменить важность" : "Change priority"}</Button>}
    {live && !notice && <Button variant="quiet" size="sm" onClick={() => open("due")}>{ru ? "Изменить срок" : "Change deadline"}</Button>}
    <Button variant="quiet" size="sm" onClick={() => open("todo")}>{ru ? "Своя задача" : "Own task"}</Button>
    {!live && !notice && task.case_id && <Button variant="quiet" size="sm" onClick={() => open("reopen")}>{ru ? "Открыть снова…" : "Reopen…"}</Button>}
    {live && !notice && <Button variant="quiet" size="sm" className="text-danger-text!" onClick={() => open("close")}>{ru ? "Закрыть задачу…" : "Close the task…"}</Button>}
  </MoreMenu>;

  const facts: [string, ReactNode][] = [
    ...(task.disposition ? [[ru ? "Решение" : "Decision", taskDispositionText(task.disposition, lang)] as [string, ReactNode]] : []),
    ...(task.due_at ? [[ru ? "Срок" : "Due", <>{fmtDateTime(task.due_at, lang)}&nbsp;UTC</>] as [string, ReactNode]] : []),
    ...(wallet ? [[ru ? "Кошелёк" : "Wallet", <><span className="break-all font-mono" translate="no">{wallet.address}</span> · {chainLabel(wallet.chain)}</>] as [string, ReactNode]] : []),
    ...(market ? [[ru ? "Пара" : "Pair", <><span className="font-mono" translate="no">{market.symbol}</span> · {ru ? "площадка" : "venue"} <span translate="no">{market.venue}</span>
      {" · "}{market.day}&nbsp;UTC</>] as [string, ReactNode]] : []),
    ...(task.kind === "triage" ? [[ru ? "Сигналов" : "Signals", `${task.signal_count} ${ru ? "из 150 в одной задаче" : "of 150 in one task"}`] as [string, ReactNode]] : []),
    ...(task.case_id ? [[ru ? "Кейс" : "Case", <><a className="link inline-flex min-h-11 items-center" href={href(`/cases/${task.case_id}`, lang)}>{ru ? "Открыть кейс" : "Open the case"}
      {task.repeat && <> · {ru ? "повтор: сигнал пришёл после закрытия кейса" : "repeat: the signal came after the case was closed"}</>}</a></>] as [string, ReactNode]] : []),
    [ru ? "Открыта" : "Opened", <>{fmtDateTime(task.created_at, lang)}&nbsp;UTC</>],
  ];
  const pills = <div className="flex min-w-0 flex-wrap items-center gap-1.5">
    <TaskOriginBadge task={task} lang={lang} />
    <StatusBadge status={task.state === "open" ? "new" : task.state === "in_work" ? "work" : "closed"}>{STATE_ONE[task.state][lang]}</StatusBadge>
    <PriorityBadge priority={task.priority} lang={lang} />
    {late && <Badge tone="warn">{ru ? "Просрочено" : "Overdue"}</Badge>}
    {task.repeat && <Badge tone="brand">{ru ? "Повтор: кейс уже был" : "Repeat: the case existed"}</Badge>}
  </div>;
  const details = <>
    <div className="space-y-4 p-5">
      <div aria-live="polite" className="empty:hidden">{message && <Notice kind={message.kind}>{message.text}</Notice>}</div>
      {notice && <Notice kind={live ? "warn" : "info"}>{noticeText(task, lang)}</Notice>}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2">
        {facts.map(([label, value]) => <div key={label} className="contents">
          <dt className="text-sm text-ink-soft">{label}</dt><dd className="min-w-0 break-words text-sm">{value}</dd>
        </div>)}
      </dl>
    </div>
    {task.kind === "triage" && <div className="border-t border-rule px-5 pt-1"><Disclosure defaultOpen summary={ru ? "Факты сигналов" : "Signal facts"} count={signals.length}>
      <p className="text-sm text-ink-soft">{ru ? "Новые сверху. Текст и сумма каждого сигнала хранятся как пришли; кейс ссылается на сигнал по номеру и сумме."
        : "Newest first. The text and sum of each signal are kept as they came; a case cites a signal by its number and sum."}</p>
      {task.signal_count > signals.length && <p className="text-sm text-ink-soft">{ru ? `Показаны последние ${signals.length}.` : `The latest ${signals.length} are shown.`}</p>}
      <ol className="divide-y divide-rule">{signals.map(signal => <SignalFacts key={signal.id} signal={signal} lang={lang} />)}</ol>
    </Disclosure></div>}
    <div className="border-t border-rule px-5 pt-1"><Disclosure summary={ru ? "Почему эта важность" : "Why this priority"}>
      <p className="text-sm text-ink-soft">{priorityReason(task, lang)}</p>
    </Disclosure></div>
    <section aria-labelledby="task-journal" className="space-y-3 border-t border-rule p-5">
      <h3 id="task-journal" className="type-h3">{ru ? "Журнал задачи" : "Task journal"}</h3>
      <p className="text-sm text-ink-soft">{ru ? "Кто, что и когда сделал с задачей. Строки только добавляются; всю цепочку проверяет страница «Журнал»."
        : "Who did what to the task, and when. Rows are only ever added; the Journal page checks the whole chain."}</p>
      <TaskJournalRows rows={view.history} lang={lang} />
      <form className="space-y-3 border-t border-rule pt-4" onSubmit={event => { event.preventDefault(); void addComment(); }}>
        <Field label={ru ? "Комментарий" : "Comment"} hint={ru ? "До 2000 знаков. Записывается в журнал задачи и не меняется." : "Up to 2,000 characters. It goes into the task journal and is never changed."}>
          <Textarea rows={3} maxLength={COMMENT_MAX} value={comment} onChange={event => setComment(event.target.value)} />
        </Field>
        <Button type="submit" size="sm" loading={busy === "comment"} loadingLabel={ru ? "Записываем…" : "Saving…"}>{ru ? "Добавить комментарий" : "Add comment"}</Button>
      </form>
    </section>
  </>;

  return <>
    {panel ? <article aria-labelledby="task-title" className="rounded-card border border-rule bg-surface shadow-card">
      <div className="p-5 pb-4">
        <div className="flex items-start justify-between gap-3">{pills}{hide}</div>
        <p className="type-kicker mt-3">{KIND_LABELS[task.kind][lang]}</p>
        <h2 id="task-title" className="type-h2 mt-1 wrap-anywhere">{name}</h2>
        {line.subject && <p className="type-small mt-1 wrap-anywhere text-ink-soft">{line.subject}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2">{primary}{more}</div>
      </div>
      <div className="border-t border-rule">{details}</div>
    </article> : <>
      <PageHeader title={name} kicker={KIND_LABELS[task.kind][lang]} back={back} action={primary || undefined} secondary={more} />
      <div className="-mt-2 mb-5 space-y-3">
        {line.subject && <p className="type-small wrap-anywhere text-ink-soft">{line.subject}</p>}
        {pills}
      </div>
      <article aria-label={name} className="rounded-card border border-rule bg-surface shadow-card">{details}</article>
    </>}
    <ConfirmDialog open={!!form} busy={!!busy} tone="primary" cancelLabel={ru ? "Отмена" : "Cancel"}
      onCancel={() => setForm(undefined)} onConfirm={submitForm}
      title={form === "close" ? `${ru ? "Закрыть задачу" : "Close the task"} «${name}»?` : form === "reopen" ? `${ru ? "Открыть снова" : "Reopen"} «${name}»?`
        : form === "case" ? `${ru ? "В кейс" : "To a case"}: «${name}»` : form === "priority" ? (ru ? "Важность задачи" : "Task priority")
          : form === "due" ? (ru ? "Срок задачи" : "Task deadline") : (ru ? "Своя задача" : "Own task")}
      confirmLabel={form === "close" ? (ru ? "Закрыть задачу" : "Close the task") : form === "reopen" ? (ru ? "Открыть снова" : "Reopen")
        : form === "case" ? (target === "new" ? (ru ? "Открыть кейс" : "Open a case") : (ru ? "Привязать" : "Link")) : form === "todo" ? (ru ? "Создать задачу" : "Create task") : (ru ? "Сохранить" : "Save")}>
      <div className="space-y-4 text-ink">
        {form === "close" && <>
          <Field label={ru ? "Код закрытия" : "Closing code"} hint={ru ? "Подозрение закрывают в кейсе: нажмите «В кейс»." : "A suspicion is closed in a case: choose «To a case»."}>
            <Select value={code} onChange={event => setCode(event.target.value)}>
              <option value="">{ru ? "Выберите код" : "Choose a code"}</option>
              {TASK_CLOSE_CODES.map(value => <option key={value} value={value}>{DISPOSITION_LABELS[value][lang]}</option>)}
            </Select>
          </Field>
          <Field label={ru ? "Причина" : "Reason"} hint={ru ? "От 20 до 2000 знаков. Видна в журнале и в выгрузках кейса." : "20 to 2,000 characters. It shows in the journal and in case exports."}>
            <Textarea rows={4} maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} />
          </Field>
        </>}
        {form === "reopen" && <Field label={ru ? "Причина" : "Reason"} hint={ru ? "От 20 до 2000 знаков. Прежний код остаётся в журнале." : "20 to 2,000 characters. The old code stays in the journal."}>
          <Textarea rows={4} maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} />
        </Field>}
        {form === "case" && <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{ru ? "Куда" : "Where"}</legend>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="task-case" checked={target === "new"} onChange={() => setTarget("new")} />
            {wallet ? (ru ? "Новый кейс: кошелёк, отчёт проверки и сигналы задачи станут доказательствами" : "A new case: the wallet, the check report and the task's signals become evidence")
              : (ru ? "Новый кейс с названием задачи; задача будет привязана к нему" : "A new case with the task's title; the task is linked to it")}</label>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="task-case" checked={target === "existing"} onChange={() => setTarget("existing")} />
            {ru ? "Существующий кейс" : "An existing case"}</label>
          {target === "existing" && (cases === undefined ? <p className="text-sm text-ink-soft">{ru ? "Загружаем кейсы…" : "Loading cases…"}</p>
            : cases === null ? <p className="text-sm text-danger-text">{ru ? "Список кейсов не загрузился." : "The case list did not load."}</p>
              : <Field label={ru ? "Кейс" : "Case"}>
                <Select value={caseId} onChange={event => setCaseId(event.target.value)}>
                  <option value="">{ru ? "Выберите кейс" : "Choose a case"}</option>
                  {cases.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
                </Select>
              </Field>)}
        </fieldset>}
        {form === "priority" && <Field label={ru ? "Важность" : "Priority"}>
          <Select value={priority} onChange={event => setPriority(event.target.value as Priority)}>
            {PRIORITIES.map(value => <option key={value} value={value}>{PRIORITY_LABELS[value][lang]}</option>)}
          </Select>
        </Field>}
        {form === "due" && <Field label={ru ? "Срок, конец дня по UTC" : "Due, end of the day in UTC"}>
          <Input type="date" min={dayUtc(1)} max={dayUtc(365)} value={due} onChange={event => setDue(event.target.value)} />
        </Field>}
        {form === "todo" && <Field label={ru ? "Что сделать" : "What to do"} hint={task.case_id ? (ru ? "Задача будет связана с тем же кейсом. Срок — 7 дней." : "It is linked to the same case. Due in 7 days.")
          : (ru ? "До 200 знаков. Срок — 7 дней." : "Up to 200 characters. Due in 7 days.")}>
          <Input maxLength={TODO_TITLE_MAX} value={title} onChange={event => setTitle(event.target.value)} autoComplete="off" />
        </Field>}
        {formError && <p role="alert" className="text-sm text-danger-text">{formError}</p>}
      </div>
    </ConfirmDialog>
  </>;
}
