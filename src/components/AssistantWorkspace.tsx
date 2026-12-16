"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { assistantPath, caseVersionPath, parseAssistantLocation, type AssistantLocation, type AssistantThread } from "@/lib/cases/assistant-location";
import { ownerJson } from "@/lib/api/client";
import type { CaseListItem, CaseView } from "@/lib/cases/model";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { answerCaseQuestion, type CaseQuestion } from "@/lib/cases/assistant";
import { AssistantAnswer, CaseAssistant, questions } from "./CaseAssistant";
import { Input, Select } from "@/components/ui/Field";

export function AssistantWorkspace({ lang, url, publicKey }: { lang: Lang; url: string; publicKey: string }) {
  const session = useBrowserSession(url, publicKey);
  const params = useSearchParams();
  const ru = lang === "ru";
  const archived = params.get("archived") === "1";
  const selection = parseAssistantLocation(params.get("case"), params.get("version"), params.get("thread"));
  const path = assistantPath(selection, archived);
  const back = <Link href={href(assistantPath(undefined, archived), lang)} className="link text-sm">{ru ? "Выбрать кейс" : "Choose a case"}</Link>;
  if ((params.has("case") || params.has("version") || params.has("thread")) && !selection) return <><p role="alert">{ru ? "Проверьте ссылку на версию кейса." : "Check the link to the case version."}</p>{back}</>;
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) return <Link className="link text-sm" href={href("/account", lang) + "?" + new URLSearchParams({ next: href(path, lang) })}>
    {ru ? "Войти, чтобы открыть свои кейсы" : "Sign in to open your cases"}
  </Link>;
  return <div key={session.user.id + path} className="space-y-4">{selection ? <>
    {back}<AssistantCase selection={selection} archived={archived} token={session.access_token} lang={lang} />
  </> : <CasePicker archived={archived} token={session.access_token} lang={lang} />}</div>;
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
  if (error === "not_found") return <p role="alert">{ru ? "Эта версия кейса недоступна." : "This case version is unavailable."}</p>;
  return <div role="alert"><p>{ru ? "Не удалось загрузить материалы кейса." : "Could not load case records."}</p>
    <button type="button" className="link text-sm" onClick={retry}>{ru ? "Повторить" : "Retry"}</button></div>;
}

function CasePicker({ archived, token, lang }: { archived: boolean; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const { data, error, retry } = useCaseResource<{ cases: CaseListItem[] }>(archived ? "/api/cases?archived=1" : "/api/cases", token);
  const [query, setQuery] = useState("");
  const rows = data?.cases.filter(row => row.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="space-y-4">
    <p>{ru ? "Выберите кейс, чтобы задать вопрос об адресе, переводе или доказательствах." : "Choose a case to ask about an address, transfer, or evidence."}</p>
    <nav className="flex gap-4" aria-label={ru ? "Состояние кейса" : "Case status"}>
      {[false, true].map(value => <Link key={String(value)} className={value === archived ? "font-semibold" : "link text-sm"}
        aria-current={value === archived ? "page" : undefined} href={href(assistantPath(undefined, value), lang)}>
        {value ? (ru ? "Архив" : "Archived") : (ru ? "Мои кейсы" : "My cases")}
      </Link>)}
    </nav>
    {!data ? <LoadState error={error} retry={retry} lang={lang} /> : !data.cases.length ? <div>
      <p>{archived ? (ru ? "Архив пуст." : "The archive is empty.") : (ru ? "Пока нет сохранённых кейсов." : "You have no saved cases yet.")}</p>
      {!archived && <Link className="link text-sm" href={href("/graphs/new", lang)}>{ru ? "Начать расследование" : "Start an investigation"}</Link>}
    </div> : <>
      <label className="block max-w-md text-sm">{ru ? "Найти по названию" : "Find by case name"}<Input type="search" className="mt-1 block w-full" value={query}
        onChange={event => setQuery(event.target.value)} /></label>
      {!rows?.length && <p>{ru ? "Кейсы с таким названием не найдены." : "No cases match this name."}</p>}
      <ul className="divide-y divide-rule">{rows?.map(row => <li key={row.id}>
        <Link className="block rounded-lg p-3 hover:bg-surface-2" href={href(assistantPath({ id: row.id, version: row.current_version }, archived), lang)}>
          <span className="break-words font-semibold text-brand">{row.title}</span>
          <span className="block text-sm text-ink-soft">{ru ? "Версия" : "Version"} {row.current_version} · {fmtDateTime(row.updated_at, lang)} UTC</span>
        </Link>
      </li>)}</ul>
    </>}
  </section>;
}

function AssistantCase({ selection, archived, token, lang }: { selection: AssistantLocation; archived: boolean; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const router = useRouter();
  const { data: view, error, retry } = useCaseResource<CaseView>(`/api/cases/${selection.id}?version=${selection.version}`, token);
  if (!view) return <LoadState error={error} retry={retry} lang={lang} />;
  const history = view.history.some(entry => entry.version === view.version) ? view.history
    : [...view.history, { version: view.version, created_at: view.versionCreatedAt }];
  return <>
    <section className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0"><h2 className="break-words text-xl font-semibold">{view.document.title}</h2>
        <Link className="link text-sm" href={href(caseVersionPath(view.item.id, view.version, selection.thread), lang)}>{ru ? "Открыть эту версию кейса" : "Open this case version"}</Link></div>
      <label className="text-sm">{ru ? "Версия для ответа" : "Answer from version"}
        <Select className="mt-1 block w-full" value={view.version} onChange={event => router.push(href(assistantPath({ id: selection.id, version: Number(event.target.value) }, archived), lang))}>
          {history.map(entry => <option key={entry.version} value={entry.version}>{entry.version} · {fmtDateTime(entry.created_at, lang)} UTC</option>)}
        </Select>
      </label>
    </section>
    {view.item.current_version > view.history.length && <form className="flex items-end gap-2" onSubmit={event => {
      event.preventDefault();
      const version = Number(new FormData(event.currentTarget).get("version"));
      if (Number.isInteger(version) && version >= 1 && version <= view.item.current_version)
        router.push(href(assistantPath({ id: selection.id, version }, archived), lang));
    }}>
      <label className="text-sm">{ru ? "Перейти к версии по номеру" : "Jump to version number"}
        <Input type="number" name="version" required min={1} max={view.item.current_version} className="mt-1 block w-full" /></label>
      <button type="submit" className="link text-sm">{ru ? "Перейти" : "Go"}</button>
    </form>}
    <ThreadWorkspace view={view} token={token} lang={lang} selection={selection} archived={archived} />
  </>;
}

type ThreadCommand = { action: "create"; title: string; id: string }
  | { action: "rename"; title: string; id: string; revision: number }
  | { action: "archive"; archived: boolean; id: string; revision: number };

function ThreadWorkspace({ view, token, lang, selection, archived }: {
  view: CaseView; token: string; lang: Lang; selection: AssistantLocation; archived: boolean;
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
    <section className="space-y-3 rounded-lg border border-rule p-4">
      <label className="block max-w-md text-sm">{ru ? "Беседа" : "Conversation"}
        <Select className="mt-1 block w-full" disabled={!data || busy} value={selection.thread || ""} onChange={e => select(e.target.value || undefined)}>
          <option value="">{ru ? "Основная беседа" : "Main conversation"}</option>
          {selection.thread && !thread && <option value={selection.thread}>{ru ? "Выбранная беседа" : "Selected conversation"}</option>}
          {[false, true].map(isArchived => <optgroup key={String(isArchived)} label={isArchived ? (ru ? "Архив" : "Archived") : (ru ? "Активные" : "Active")}>
            {data?.threads.filter(t => t.archived === isArchived).map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
          </optgroup>)}
        </Select>
      </label>
      {error && <LoadState error={error} retry={retry} lang={lang} />}
      {data && <details><summary className="link text-sm">{ru ? "Новая беседа" : "New conversation"}</summary>
        <form className="mt-2 flex flex-wrap items-end gap-3" onSubmit={e => {
          e.preventDefault();
          const title = String(new FormData(e.currentTarget).get("title")).trim();
          if (!title) return;
          if (creation.current?.title !== title) creation.current = { title, id: crypto.randomUUID() };
          void change({ action: "create", ...creation.current });
        }}><label>{ru ? "Название беседы" : "Conversation name"}<Input className="mt-1 block w-full" required name="title" maxLength={100} pattern=".*\S.*" /></label>
          <button type="submit" className="link text-sm" disabled={busy}>{ru ? "Создать" : "Create"}</button></form></details>}
      {thread && <details><summary className="link text-sm">{ru ? "Управление беседой" : "Manage conversation"}</summary>
        <form className="my-2 flex flex-wrap items-end gap-3" onSubmit={e => {
          e.preventDefault();
          const title = String(new FormData(e.currentTarget).get("title")).trim();
          if (title) void change({ action: "rename", id: thread.id, revision: thread.revision, title });
        }}><label>{ru ? "Изменить название" : "Edit name"}<Input className="mt-1 block w-full" key={thread.revision} required name="title" defaultValue={thread.title} maxLength={100} pattern=".*\S.*" /></label>
          <button type="submit" className="link text-sm" disabled={busy}>{ru ? "Переименовать" : "Rename"}</button></form>
        <button type="button" className="link text-sm" disabled={busy} onClick={() => void change({ action: "archive", id: thread.id, revision: thread.revision, archived: !thread.archived })}>
          {thread.archived ? (ru ? "Восстановить беседу" : "Restore conversation") : (ru ? "Архивировать беседу" : "Archive conversation")}
        </button></details>}
      {message && <p role="alert">{message}</p>}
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
    {failed && <div role="alert" className="flex flex-wrap gap-3 text-sm">
      <p>{ru ? "Ответ открыт. Сохранить вопрос в истории не удалось." : "The answer is open. Saving the question to history failed."}</p>
      <button type="button" disabled={saving} className="link text-sm" onClick={() => void save(failed)}>{ru ? "Повторить сохранение" : "Retry save"}</button>
      <button type="button" disabled={saving} className="link text-sm" onClick={() => setFailed(undefined)}>{ru ? "Продолжить без записи" : "Continue without saving"}</button>
    </div>}
    <QuestionHistory key={refresh} casePath={caseVersionPath(view.item.id, view.version, thread?.id)} path={path} view={view} token={token} lang={lang} />
  </>;
}

function QuestionHistory({ path, casePath, view, token, lang }: { path: string; casePath: string; view: CaseView; token: string; lang: Lang }) {
  const ru = lang === "ru";
  const [pages, setPages] = useState<string[]>([""]);
  const before = pages[pages.length - 1];
  return <section className="space-y-3"><h2 className="text-lg font-semibold">{ru ? "История вопросов" : "Question history"}</h2>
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
      return <div key={row.seq} className="rounded-lg border border-rule p-3 text-sm">
        <button type="button" className="w-full text-left" aria-expanded={!!answer} onClick={() => setOpened(answer ? undefined : row.seq)}>
          <span className="font-medium text-brand">{questions[q.kind][lang]}</span>
          {detail && <span className="block break-all font-mono">{detail}</span>}
          {q.kind === "transfer" && <span className="block">{q.direction === "all" ? (ru ? "Все направления" : "All directions")
            : q.direction === "incoming" ? (ru ? "Входящие" : "Incoming") : (ru ? "Исходящие" : "Outgoing")}</span>}
          <span className="block text-xs text-ink-soft">{fmtDateTime(row.asked_at, lang)} UTC</span>
        </button>
        {answer && <div className="mt-3 border-t border-rule pt-3"><AssistantAnswer answer={answer} lang={lang}
          base={href(casePath, lang)} /></div>}
      </div>;
    })}
    <div className="flex gap-3">
      {previous && <button type="button" className="link text-sm" onClick={previous}>{ru ? "Новее" : "Newer"}</button>}
      {data.next && <button type="button" className="link text-sm" onClick={() => next(data.next!)}>{ru ? "Старее" : "Older"}</button>}
    </div>
  </>;
}
