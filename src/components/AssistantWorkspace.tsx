"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { assistantPath, caseVersionPath, parseAssistantLocation, type AssistantLocation, type AssistantThread } from "@/lib/cases/assistant-location";
import { ownerJson } from "@/lib/api/client";
import type { CaseListItem, CaseView } from "@/lib/cases/model";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { answerCaseQuestion, type CaseQuestion } from "@/lib/cases/assistant";
import { utcMinute } from "@/core/tasks/TaskList";
import { AssistantAnswer, CaseAssistant, questions } from "./CaseAssistant";
import { Input, Select, Field } from "@/components/ui/Field";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { Disclosure } from "@/components/ui/Disclosure";
import { Tabs } from "@/components/ui/Tabs";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";

export function AssistantWorkspace({ lang, url, publicKey }: { lang: Lang; url: string; publicKey: string }) {
  const session = useBrowserSession(url, publicKey);
  const params = useSearchParams();
  const ru = lang === "ru";
  const archived = params.get("archived") === "1";
  const selection = parseAssistantLocation(params.get("case"), params.get("version"), params.get("thread"));
  const path = assistantPath(selection, archived);
  const back = <Link href={href(assistantPath(undefined, archived), lang)} className="link inline-flex min-h-11 items-center text-sm">{ru ? "Выбрать кейс" : "Choose a case"}</Link>;
  if ((params.has("case") || params.has("version") || params.has("thread")) && !selection) return <><p role="alert">{ru ? "Проверьте ссылку на версию кейса." : "Check the link to the case version."}</p>{back}</>;
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) return <SignInPrompt lang={lang} next={path} what={ru ? "Помощник" : "Assistant"} />;
  return <div key={session.user.id + path} className="space-y-4">{selection
    ? <AssistantCase selection={selection} archived={archived} token={session.access_token} lang={lang} other={back} />
    : <CasePicker archived={archived} token={session.access_token} lang={lang} />}</div>;
}

function useCaseResource<T>(path: string, token: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void ownerJson<T>(path, token, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setData(value);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "unavailable");
    });
    return () => controller.abort();
  }, [token, path, attempt]);
  return { data, error, retry: () => { setError(""); setAttempt(n => n + 1); } };
}

function LoadState({ error, retry, lang }: { error: string; retry: () => void; lang: Lang }) {
  const ru = lang === "ru";
  if (!error) return <p role="status">{ru ? "Загружаем материалы…" : "Loading case records…"}</p>;
  if (error === "not_found") return <Notice kind="error" live>{ru ? "Эта версия кейса недоступна." : "This case version is unavailable."}</Notice>;
  return <Notice kind="error" live action={<Button size="sm" onClick={retry}>{ru ? "Повторить" : "Retry"}</Button>}>
    {ru ? "Не удалось загрузить материалы кейса." : "Could not load case records."}</Notice>;
}

function CasePicker({ archived, token, lang }: { archived: boolean; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const { data, error, retry } = useCaseResource<{ cases: CaseListItem[] }>(archived ? "/api/cases?archived=1" : "/api/cases", token);
  const [query, setQuery] = useState("");
  const rows = data?.cases.filter(row => row.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="space-y-4">
    <p>{ru ? "Выберите кейс, чтобы задать вопрос об адресе, переводе или доказательствах." : "Choose a case to ask about an address, transfer, or evidence."}</p>
    <Tabs label={ru ? "Состояние кейса" : "Case status"} current={archived ? "archived" : "open"} items={[
      { id: "open", label: ru ? "Открытые" : "Open", href: href(assistantPath(undefined, false), lang) },
      { id: "archived", label: ru ? "Архив" : "Archive", href: href(assistantPath(undefined, true), lang) },
    ]} />
    {!data ? <LoadState error={error} retry={retry} lang={lang} /> : !data.cases.length ? <EmptyState
      title={archived ? (ru ? "Архив пуст" : "The archive is empty") : (ru ? "Кейсов пока нет" : "No cases yet")}
      text={archived ? (ru ? "Кейсы из архива появятся здесь." : "Archived cases appear here.") : (ru ? "Помощник отвечает по сохранённым кейсам. Начните расследование, чтобы задать вопрос." : "The assistant answers from saved cases. Start an investigation to ask a question.")}
      action={!archived && <ButtonLink size="sm" href={href("/graphs/new", lang)}>{ru ? "Начать расследование" : "Start an investigation"}</ButtonLink>} /> : <>
      <div className="max-w-md"><Field label={ru ? "Найти по названию" : "Find by case name"}><Input type="search" className="w-full" value={query}
        onChange={event => setQuery(event.target.value)} /></Field></div>
      {!rows?.length && <p>{ru ? "Кейсы с таким названием не найдены." : "No cases match this name."}</p>}
      <ul className="divide-y divide-rule">{rows?.map(row => <li key={row.id}>
        <Link className="block rounded-md p-3 hover:bg-surface-2" href={href(assistantPath({ id: row.id, version: row.current_version }, archived), lang)}>
          <span className="break-words font-semibold text-ink">{row.title}</span>
          <span className="block text-sm text-ink-soft">{ru ? "Версия" : "Version"} {row.current_version} · {fmtDateTime(row.updated_at, lang)} UTC</span>
        </Link>
      </li>)}</ul>
    </>}
  </section>;
}

/** The case, its version and its conversation in one card; `other` leads to the list of cases. */
function AssistantCase({ selection, archived, token, lang, other }: { selection: AssistantLocation; archived: boolean; token: string; lang: Lang; other: ReactNode }) {
  const ru = lang === "ru";
  const router = useRouter();
  const { data: view, error, retry } = useCaseResource<CaseView>(`/api/cases/${selection.id}?version=${selection.version}`, token);
  if (!view) return <><LoadState error={error} retry={retry} lang={lang} />{error && other}</>;
  const history = view.history.some(entry => entry.version === view.version) ? view.history
    : [...view.history, { version: view.version, created_at: view.versionCreatedAt }];
  const head = <>
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0"><h2 className="type-h2 break-words">{view.document.title}</h2>{other}</div>
      <Field label={ru ? "Версия для ответа" : "Answer from version"}>
        <Select className="w-full" value={view.version} onChange={event => router.push(href(assistantPath({ id: selection.id, version: Number(event.target.value) }, archived), lang))}>
          {history.map(entry => <option key={entry.version} value={entry.version}>{entry.version} · {utcMinute(entry.created_at, lang)} UTC</option>)}
        </Select>
      </Field>
    </div>
    {view.item.current_version > view.history.length && <form className="flex items-end gap-2" onSubmit={event => {
      event.preventDefault();
      const version = Number(new FormData(event.currentTarget).get("version"));
      if (Number.isInteger(version) && version >= 1 && version <= view.item.current_version)
        router.push(href(assistantPath({ id: selection.id, version }, archived), lang));
    }}>
      <Field label={ru ? "Перейти к версии по номеру" : "Jump to version number"} required>
        <Input type="number" inputMode="numeric" name="version" min={1} max={view.item.current_version} className="w-full" /></Field>
      <Button type="submit" size="sm">{ru ? "Перейти" : "Go"}</Button>
    </form>}
  </>;
  return <ThreadWorkspace head={head} view={view} token={token} lang={lang} selection={selection} archived={archived} />;
}

type ThreadCommand = { action: "create"; title: string; id: string }
  | { action: "rename"; title: string; id: string; revision: number }
  | { action: "archive"; archived: boolean; id: string; revision: number };

function ThreadWorkspace({ head, view, token, lang, selection, archived }: {
  head: ReactNode; view: CaseView; token: string; lang: Lang; selection: AssistantLocation; archived: boolean;
}) {
  const router = useRouter();
  const ru = lang === "ru";
  const path = `/api/cases/${selection.id}/assistant/threads?version=${selection.version}`;
  const { data, error, retry } = useCaseResource<{ threads: AssistantThread[] }>(path, token);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const creation = useRef<{ title: string; id: string } | null>(null);
  const select = (thread?: string) => router.push(href(assistantPath({ ...selection, thread }, archived), lang));
  async function change(command: ThreadCommand) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await ownerJson(path, token, { method: "POST", json: command });
      if (command.action === "create") select(command.id);
      else retry();
    } catch (reason) {
      if (reason instanceof Error && reason.message === "conflict") {
        setMessage(ru ? "Беседа изменилась. Проверьте название и статус перед повтором." : "Conversation changed. Review its name and status before retrying.");
        retry();
      } else setMessage(ru ? "Не удалось сохранить изменение. Попробуйте ещё раз." : "Could not save the change. Try again.");
    } finally { sending.current = false; setBusy(false); }
  }
  const thread = data?.threads.find(row => row.id === selection.thread);
  return <>
    <section className="space-y-4 rounded-card border border-rule bg-surface p-5 shadow-card sm:p-6">
      {head}
      <div className="space-y-3 border-t border-rule pt-4">
        <div className="max-w-md"><Field label={ru ? "Беседа" : "Conversation"}>
          <Select className="w-full" disabled={!data || busy} value={selection.thread || ""} onChange={e => select(e.target.value || undefined)}>
            <option value="">{ru ? "Основная беседа" : "Main conversation"}</option>
            {selection.thread && !thread && <option value={selection.thread}>{ru ? "Выбранная беседа" : "Selected conversation"}</option>}
            {[false, true].map(isArchived => <optgroup key={String(isArchived)} label={isArchived ? (ru ? "Архив" : "Archived") : (ru ? "Активные" : "Active")}>
              {data?.threads.filter(t => t.archived === isArchived).map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
            </optgroup>)}
          </Select>
        </Field></div>
        {error && <LoadState error={error} retry={retry} lang={lang} />}
        {data && <Disclosure summary={ru ? "Новая беседа" : "New conversation"}>
          <form className="flex flex-wrap items-end gap-3" onSubmit={e => {
            e.preventDefault();
            const title = String(new FormData(e.currentTarget).get("title")).trim();
            if (!title) return;
            if (creation.current?.title !== title) creation.current = { title, id: crypto.randomUUID() };
            void change({ action: "create", ...creation.current });
          }}><Field label={ru ? "Название беседы" : "Conversation name"} required><Input className="w-full" name="title" maxLength={100} pattern=".*\S.*" /></Field>
            <Button type="submit" size="sm" disabled={busy}>{ru ? "Создать беседу" : "Create conversation"}</Button></form></Disclosure>}
        {thread && <Disclosure summary={ru ? "Управление беседой" : "Manage conversation"}>
          <form className="mb-3 flex flex-wrap items-end gap-3" onSubmit={e => {
            e.preventDefault();
            const title = String(new FormData(e.currentTarget).get("title")).trim();
            if (title) void change({ action: "rename", id: thread.id, revision: thread.revision, title });
          }}><Field label={ru ? "Изменить название" : "Edit name"} required><Input className="w-full" key={thread.revision} name="title" defaultValue={thread.title} maxLength={100} pattern=".*\S.*" /></Field>
            <Button type="submit" size="sm" disabled={busy}>{ru ? "Переименовать" : "Rename"}</Button></form>
          <Button size="sm" disabled={busy} onClick={() => void change({ action: "archive", id: thread.id, revision: thread.revision, archived: !thread.archived })}>
            {thread.archived ? (ru ? "Восстановить беседу" : "Restore conversation") : (ru ? "Отправить беседу в архив" : "Archive conversation")}
          </Button></Disclosure>}
        {message && <Notice kind="warn" live>{message}</Notice>}
      </div>
    </section>
    {selection.thread && !thread ? (data ? <p role="alert">{ru ? "Беседа недоступна в этой версии кейса." : "Conversation unavailable in this case version."}</p> : !error && <LoadState error="" retry={retry} lang={lang} />)
      : <VersionConversation key={thread?.id || "main"} view={view} token={token} lang={lang} thread={thread} onArchived={retry} />}
  </>;
}

type Asked = { seq: string; asked_at: string; question: CaseQuestion };
type Pending = { requestId: string; question: CaseQuestion };

function VersionConversation({ view, token, lang, thread, onArchived }: { view: CaseView; token: string; lang: Lang; thread?: AssistantThread; onArchived: () => void }) {
  const ru = lang === "ru";
  const path = `/api/cases/${view.item.id}/assistant?version=${view.version}` + (thread ? "&thread=" + thread.id : "");
  const [refresh, setRefresh] = useState(0);
  const [failed, setFailed] = useState<Pending>();
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
  async function save(entry: Pending) {
    if (sending.current) return;
    sending.current = true;
    setSaving(true);
    try {
      await ownerJson(path, token, { method: "POST", json: entry });
      setFailed(undefined);
      setRefresh(n => n + 1);
    } catch (reason) {
      if (reason instanceof Error && reason.message === "archived") onArchived();
      else setFailed(entry);
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }
  return <>
    {thread?.archived ? <p role="status">{ru ? "Беседа в архиве. История доступна для чтения." : "Archived conversation. Its history is available to read."}</p> : <CaseAssistant view={view} lang={lang} threadId={thread?.id} standalone saving={saving || !!failed}
      onQuestion={question => void save({ requestId: crypto.randomUUID(), question })} />}
    {failed && <Notice kind="error" live action={<div className="flex flex-wrap gap-2">
      <Button size="sm" loading={saving} onClick={() => void save(failed)}>{ru ? "Повторить сохранение" : "Retry save"}</Button>
      <Button variant="quiet" size="sm" disabled={saving} onClick={() => setFailed(undefined)}>{ru ? "Продолжить без записи" : "Continue without saving"}</Button>
    </div>}>{ru ? "Ответ открыт. Сохранить вопрос в истории не удалось." : "The answer is open. Saving the question to history failed."}</Notice>}
    <QuestionHistory key={refresh} casePath={caseVersionPath(view.item.id, view.version, thread?.id)} path={path} view={view} token={token} lang={lang} />
  </>;
}

function QuestionHistory({ path, casePath, view, token, lang }: { path: string; casePath: string; view: CaseView; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [pages, setPages] = useState<string[]>([""]);
  const before = pages[pages.length - 1];
  return <section className="space-y-3"><h2 className="type-h2">{ru ? "История вопросов" : "Question history"}</h2>
    <QuestionPage key={before} casePath={casePath} path={path + (before ? "&before=" + before : "")} view={view} token={token} lang={lang}
      previous={before ? () => setPages(p => p.slice(0, -1)) : undefined} next={cursor => setPages(p => [...p, cursor])} />
  </section>;
}

function QuestionPage({ path, casePath, view, token, lang, previous, next }: {
  path: string; casePath: string; view: CaseView; token: string; lang: Lang; previous?: () => void; next: (cursor: string) => void;
}) {
  const ru = lang === "ru";
  const { data, error, retry } = useCaseResource<{ rows: Asked[]; next: string | null }>(path, token);
  const [opened, setOpened] = useState<string>();
  if (!data) return <LoadState error={error} retry={retry} lang={lang} />;
  return <>
    {!data.rows.length && <p className="text-sm text-ink-soft">{ru ? "Здесь появятся вопросы к этой версии кейса." : "Questions asked about this case version will appear here."}</p>}
    {data.rows.map(row => {
      const q = row.question;
      const answer = row.seq === opened ? answerCaseQuestion(view.document, q) : undefined;
      const detail = q.kind === "path" ? q.from + " → " + q.to : q.kind === "overview" ? "" : q.kind === "transfer" ? q.lookup : q.address;
      return <details key={row.seq} open={Boolean(answer)} className="rounded-md border border-rule px-3 text-sm" onToggle={event => {
        const open = event.currentTarget.open;
        if (open !== Boolean(answer)) setOpened(open ? row.seq : undefined);
      }}>
        <summary className="block min-h-11 cursor-pointer list-none py-3 [&::-webkit-details-marker]:hidden">
          <span className="font-semibold text-ink">{questions[q.kind][lang]}</span>
          {detail && <span className="block break-all font-mono">{detail}</span>}
          {q.kind === "transfer" && <span className="block">{q.direction === "all" ? (ru ? "Все направления" : "All directions")
            : q.direction === "incoming" ? (ru ? "Входящие" : "Incoming") : (ru ? "Исходящие" : "Outgoing")}</span>}
          <span className="block text-xs text-ink-soft">{fmtDateTime(row.asked_at, lang)} UTC</span>
        </summary>
        {answer && <div className="mb-3 border-t border-rule pt-3"><AssistantAnswer answer={answer} lang={lang}
          base={href(casePath, lang)} /></div>}
      </details>;
    })}
    <div className="flex gap-3">
      {previous && <Button size="sm" onClick={previous}>{ru ? "Новее" : "Newer"}</Button>}
      {data.next && <Button size="sm" onClick={() => next(data.next!)}>{ru ? "Старее" : "Older"}</Button>}
    </div>
  </>;
}
