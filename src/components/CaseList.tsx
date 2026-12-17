"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { CaseHeaderBadges } from "@/components/CaseLifecycle";
import { GraphLibraryOverview } from "@/components/GraphLibraryOverview";
import { GraphLibraryThumbnail } from "@/components/GraphLibraryThumbnail";
import { AddressText } from "@/components/ui/AddressText";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, Input, Select } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { Tabs } from "@/components/ui/Tabs";
import { ownerJson } from "@/lib/api/client";
import { graphLibraryFocusQuery, graphListPath, graphSearchModes, readGraphSearch, withGraphReturn, type GraphLibraryItem, type GraphLibrarySearch, type GraphSearchMode } from "@/lib/cases/graph-library";
import { CASE_LIMITS, type CaseListItem, type CaseSnapshot } from "@/lib/cases/model";
import { reportSourceQuery, type CaseReportSource } from "@/lib/cases/report-source";
import { casePath, savedGraphPath, statusText } from "@/lib/cases/workspace-text";
import { chainLabel } from "@/lib/chains/chain";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";

export type SignedProps = { token: string; lang: Lang; source?: CaseReportSource };

/** «Новый кейс» in the page header links to #case-new: the hash opens the window that asks the title. */
const NEW_CASE = "#case-new";
function subscribeToHash(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

export function CaseList({ token, lang, source, graphLibrary, initialSearch }: SignedProps & { graphLibrary?: boolean; initialSearch?: GraphLibrarySearch }) {
  const router = useRouter();
  const ru = lang === "ru";
  type ListItem = CaseListItem & Partial<GraphLibraryItem>;
  const [archived, setArchived] = useState(false);
  const [items, setItems] = useState<ListItem[]>();
  const [filter, setFilter] = useState(initialSearch?.q ?? "");
  const [searchMode, setSearchMode] = useState<GraphSearchMode>(initialSearch?.mode ?? "auto");
  const [query, setQuery] = useState<GraphLibrarySearch>(() => initialSearch ?? readGraphSearch({}));
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [attaching, setAttaching] = useState<string>();
  const [createdCase, setCreatedCase] = useState<string>();
  const creationId = useRef<string | null>(null);
  const newCase = useRef<HTMLDialogElement>(null);
  const newCaseTitle = useId();
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash, () => "");
  const askTitle = !source && !graphLibrary && hash === NEW_CASE;
  const reportQuery = source && !graphLibrary ? reportSourceQuery(source) : "";
  const [report, setReport] = useState<Pick<CaseSnapshot, "address" | "chain" | "checkedAt">>();
  const [reportError, setReportError] = useState("");
  const [reportAttempt, setReportAttempt] = useState(0);
  const caseFilter = reportQuery ? filter.trim().toLocaleLowerCase(lang) : "";
  const visibleItems = caseFilter ? items?.filter(item => item.title.toLocaleLowerCase(lang).includes(caseFilter)) : items;

  useEffect(() => {
    if (!reportQuery) return;
    const controller = new AbortController();
    void ownerJson<{ snapshot: CaseSnapshot }>(`/api/cases/report?${reportQuery}`, token, { signal: controller.signal })
      .then(({ snapshot }) => {
        if (!controller.signal.aborted) setReport({ address: snapshot.address, chain: snapshot.chain, checkedAt: snapshot.checkedAt });
      })
      .catch(error => {
        if (!controller.signal.aborted) setReportError(error instanceof Error ? error.message : "unavailable");
      });
    return () => controller.abort();
  }, [reportQuery, reportAttempt, token]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ q: query.q, mode: query.mode, page: String(query.page) });
    const path = graphLibrary ? `/api/graphs?${params}` : archived ? "/api/cases?archived=1" : "/api/cases";
    ownerJson<{ cases?: CaseListItem[]; graphs?: ListItem[]; more?: boolean }>(path, token, { signal: controller.signal })
      .then(({ cases, graphs, more }) => {
        if (controller.signal.aborted) return;
        setItems(graphs ?? cases);
        setMore(more ?? false);
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        setItems(undefined);
        setMore(false);
        setMessage(statusText(error, ru));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token, ru, graphLibrary, query, archived]);

  useEffect(() => {
    const dialog = newCase.current;
    if (!dialog) return;
    if (askTitle && !dialog.open) dialog.showModal();
    if (!askTitle && dialog.open) dialog.close();
  }, [askTitle]);

  /** Closing the window drops the hash, so that «Новый кейс» opens it again. */
  function closeNewCase() {
    if (busy) return;
    history.replaceState(history.state, "", window.location.pathname + window.location.search);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }

  function search(q: string, mode: GraphSearchMode, page: number) {
    const next = { q, mode, page };
    const target = href(graphListPath(next, source && reportSourceQuery(source)), lang);
    if (target !== window.location.pathname + window.location.search) {
      router.push(target, { scroll: false });
      return;
    }
    setLoading(true);
    setMessage("");
    setQuery(next);
  }

  async function create() {
    if (busy || attaching || (reportQuery && !report)) return;
    setBusy(true);
    setMessage("");
    creationId.current ??= crypto.randomUUID();
    try {
      const { id, version } = await ownerJson<{ id: string; version: number }>("/api/cases", token, {
        method: "POST", body: JSON.stringify({ id: creationId.current, title,
          graph: source ? { positions: {}, snapshotIds: [], reportSource: source } : undefined }),
      });
      router.push(source ? savedGraphPath(lang, id, version) : casePath(lang, id));
    } catch (error) {
      if (error instanceof Error && error.message === "already_created" && creationId.current) {
        setCreatedCase(creationId.current);
        setMessage(ru ? "Кейс с этим отчётом уже создан." : "A case with this report was already created.");
      } else setMessage(statusText(error, ru));
      setBusy(false);
    }
  }

  async function attach(id: string) {
    if (!source || !report || busy || attaching) return;
    setAttaching(id);
    setMessage("");
    try {
      const { version } = await ownerJson<{ version: number }>(`/api/cases/${id}/report`, token, {
        method: "POST", body: JSON.stringify(source),
      });
      router.push(savedGraphPath(lang, id, version));
    } catch (error) {
      setMessage(error instanceof Error && error.message === "conflict"
        ? (ru ? "Кейс обновился. Нажмите «Добавить» ещё раз, чтобы использовать последнюю версию." : "The case was updated. Select Add again to use its latest version.")
        : statusText(error, ru));
      setAttaching(undefined);
    }
  }

  const caseHref = (item: ListItem) => withGraphReturn(item.match
    ? `${casePath(lang, item.id)}?${new URLSearchParams({ version: String(item.match.version), ...Object.fromEntries(graphLibraryFocusQuery(item.match)) })}#case-${item.match.section}`
    : casePath(lang, item.id) + (source ? `?${reportSourceQuery(source)}` : "") + (graphLibrary && item.nodes ? "#case-graph" : ""), graphLibrary ? query : undefined);
  const versionLine = (item: ListItem) => <p className="text-sm text-ink-soft tabular-nums">{item.closed && (ru ? "Закрыт · " : "Closed · ")}{ru ? "Версия" : "Version"} {item.match?.version ?? item.current_version}
    {item.updated_at && <> · <span className="whitespace-nowrap">{fmtDateTime(item.updated_at, lang)}&nbsp;UTC</span></>}
    {item.match && item.match.version < item.current_version && (ru ? ` · Текущая версия ${item.current_version}` : ` · Current version ${item.current_version}`)}
  </p>;
  const matchLine = (item: ListItem) => item.match && item.match.kind !== "title" && <p className="break-words text-sm text-ink-soft">
    {item.match.nameKind === "entity" ? (ru ? "Лицо или организация" : "Entity")
      : item.match.nameKind === "label" ? (ru ? "Метка узла" : "Node label")
      : item.match.kind === "node" ? (ru ? "Заметка к переводу" : "Transfer note")
      : item.match.kind === "address" ? (ru ? "Адрес" : "Address") : (ru ? "Хеш транзакции" : "Transaction hash")}
    {item.match.name ? ` · ${item.match.name}` : ` · ${item.match.chains.map(chain => chainLabel(chain)).join(" / ")}`}
    {item.match.section === "evidence" && (ru ? " · В доказательствах" : " · In evidence")}
  </p>;
  const titleField = <Field label={ru ? "Название" : "Name"}>
    <Input value={title} maxLength={CASE_LIMITS.title} onChange={event => setTitle(event.target.value)} required />
  </Field>;
  const createdLink = createdCase && <a className="link flex min-h-11 items-center text-sm" href={savedGraphPath(lang, createdCase, 1)}>
    {ru ? "Открыть созданный кейс" : "Open the created case"}
  </a>;

  return (
    <div className={source && !graphLibrary ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]" : "space-y-4"}>
      {graphLibrary && !source && <GraphLibraryOverview lang={lang} token={token} search={query} />}
      {reportQuery && <div className="min-w-0 lg:col-span-2">
        {report ? <Notice kind="info" title={ru ? "Отчёт для добавления" : "Report to add"}>
          <p className="text-sm text-ink-soft">{chainLabel(report.chain)} · {ru ? "проверка от" : "checked on"}{" "}<time className="whitespace-nowrap" dateTime={report.checkedAt}>{fmtDateTime(report.checkedAt, lang, true)}&nbsp;UTC</time></p>
          <div className="mt-1"><AddressText value={report.address} lang={lang} /></div>
        </Notice> : reportError ? <Notice kind="error" live title={ru ? "Отчёт не загрузился" : "The report did not load"}
          action={reportError !== "snapshot_missing" && <Button size="sm" onClick={() => {
            setReportError("");
            setReportAttempt(value => value + 1);
          }}>{ru ? "Повторить" : "Retry"}</Button>}>{statusText(new Error(reportError), ru)}</Notice>
        : <p role="status" className="text-sm text-ink-soft">{ru ? "Загружаем отчёт…" : "Loading the report…"}</p>}
      </div>}
      <section className={graphLibrary ? "space-y-4" : "rounded-md border border-rule bg-surface p-5"}>
        {graphLibrary ? (
          <div className="space-y-1">
            <form role="search" className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); search(filter.trim(), searchMode, 0); }}>
              <div className="min-w-0 flex-1 basis-60"><Field label={ru ? "Поиск графа" : "Find a graph"}>
                <Input type="search" value={filter} maxLength={CASE_LIMITS.title} spellCheck={false}
                  placeholder={ru ? "Название, метка, адрес или хеш…" : "Name, label, address or hash…"}
                  onChange={event => setFilter(event.target.value)} />
              </Field></div>
              <Field label={ru ? "Искать по" : "Search by"}>
                <Select value={searchMode} onChange={event => setSearchMode(event.target.value as GraphSearchMode)}>
                  {graphSearchModes.map(mode => <option key={mode} value={mode}>{(ru
                    ? { auto: "Авто", title: "Название", label: "Метка узла", entity: "Лицо или организация", address: "Адрес", transaction: "Хеш транзакции" }
                    : { auto: "Auto", title: "Name", label: "Node label", entity: "Entity", address: "Address", transaction: "Transaction hash" })[mode]}</option>)}
                </Select>
              </Field>
              <Button type="submit" disabled={loading}>{ru ? "Найти" : "Search"}</Button>
              {(query.q || query.page > 0 || query.mode !== "auto") && <Button variant="quiet"
                onClick={() => search("", "auto", 0)}>{ru ? "Сбросить поиск" : "Clear search"}</Button>}
            </form>
            <a className="link inline-flex min-h-11 items-center text-sm" href={href("/address-history", lang)}>{ru ? "Найти графы и другие упоминания по адресу" : "Find graphs and other mentions by address"}</a>
          </div>
        ) : !source && <Tabs label={ru ? "Состояние кейсов" : "Case state"} current={archived ? "archive" : "open"}
          items={[{ id: "open", label: ru ? "Открытые" : "Open" }, { id: "archive", label: ru ? "Архив" : "Archive" }]}
          onSelect={id => { if ((id === "archive") !== archived) { setLoading(true); setArchived(id === "archive"); } }} />}
        {source && !graphLibrary && Boolean(items?.length) && <div className="max-w-md"><Field label={ru ? "Найти кейс по названию" : "Find a case by name"}>
          <Input type="search" value={filter} maxLength={CASE_LIMITS.title} onChange={event => setFilter(event.target.value)} />
        </Field></div>}
        {loading && <p className="mt-3 text-ink-soft" role="status">{ru ? "Загружаем…" : "Loading…"}</p>}
        {!loading && items?.length === 0 && (graphLibrary
          ? query.q ? <EmptyState title={ru ? "Ничего не найдено" : "Nothing found"} text={ru ? "Измените запрос или сбросьте поиск." : "Change the query or clear the search."}
            action={<Button onClick={() => search("", "auto", 0)}>{ru ? "Сбросить поиск" : "Clear search"}</Button>} />
            : <EmptyState title={ru ? "Расследований нет" : "No investigations yet"} text={ru ? "Начните с адреса: нажмите «Новое расследование» и вставьте адрес TRON или Bitcoin." : "Start from an address: choose “New investigation” and paste a TRON or Bitcoin address."} />
          : archived ? <EmptyState title={ru ? "Архив пуст" : "The archive is empty"} text={ru ? "Сюда попадают кейсы, которые вы отправили в архив." : "Cases you archive appear here."} />
          : <EmptyState title={ru ? "Кейсов пока нет" : "No cases yet"} text={source ? (ru ? "Создайте кейс с этим отчётом в форме «Новый кейс»." : "Create a case with this report in the “New case” form.")
            : (ru ? "Кейс можно завести из отчёта или с нуля: нажмите «Новый кейс»." : "Start a case from a report or from scratch: choose “New case”.")} />)}
        {!loading && caseFilter && visibleItems?.length === 0 && <p className="mt-3 text-sm text-ink-soft" role="status">
          {ru ? "Кейсов с таким названием нет." : "No cases match that name."}
        </p>}
        {/* Investigations are cards with the thumbnail of the graph; cases are rows: title, version, state pills. */}
        {graphLibrary ? <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {!loading && visibleItems?.map(item => <li key={item.id}
            className="relative min-w-0 rounded-card border border-rule bg-surface p-3 hover:border-line-strong focus-within:border-line-strong">
            <GraphLibraryThumbnail preview={item.preview} ru={ru} />
            <a className="link mt-2 inline-flex min-h-11 items-center font-semibold wrap-anywhere after:absolute after:inset-0 after:rounded-card" href={caseHref(item)}>{item.title}</a>
            {versionLine(item)}
            {matchLine(item)}
            <p className="text-sm text-ink-soft">{item.nodes} {ru ? "узл." : item.nodes === 1 ? "node" : "nodes"} · {item.edges} {ru ? "связ." : item.edges === 1 ? "edge" : "edges"}</p>
          </li>)}
        </ul> : <ul className="mt-2 divide-y divide-rule">
          {!loading && visibleItems?.map(item => <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
            <div className="min-w-0 flex-1 basis-64">
              {source ? <span className="block min-w-0 break-words font-semibold">{item.title}</span>
                : <a className="link inline-flex min-h-11 items-center font-semibold wrap-anywhere" href={caseHref(item)}>{item.title}</a>}
              {versionLine(item)}
            </div>
            {source ? <Button size="sm" disabled={!report || busy || Boolean(attaching) || item.closed} onClick={() => void attach(item.id)}
              aria-label={ru ? `Добавить в кейс «${item.title}»` : `Add to case “${item.title}”`}>
              {attaching === item.id ? (ru ? "Добавляем…" : "Adding…") : (ru ? "Добавить" : "Add")}
            </Button> : <div className="flex flex-wrap gap-1.5"><CaseHeaderBadges item={item} lang={lang} /></div>}
          </li>)}
        </ul>}
        {graphLibrary && (query.page > 0 || more) && <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-soft">{ru ? "Страница" : "Page"} {query.page + 1}</span>
          <Button size="sm" disabled={loading || query.page === 0} onClick={() => search(query.q, query.mode, query.page - 1)}>{ru ? "Предыдущая страница" : "Previous page"}</Button>
          <Button size="sm" disabled={loading || !more || query.page >= 1000} onClick={() => search(query.q, query.mode, query.page + 1)}>{ru ? "Следующая страница" : "Next page"}</Button>
        </div>}
      </section>
      {source && !graphLibrary && <form id="case-new" className="scroll-mt-24 space-y-4 rounded-md border border-rule bg-surface p-5" onSubmit={event => { event.preventDefault(); void create(); }}>
        <h2 className="type-h3">{ru ? "Новый кейс" : "New case"}</h2>
        {titleField}
        <Button type="submit" variant="primary" disabled={Boolean(reportQuery && !report) || Boolean(attaching) || Boolean(createdCase) || !title.trim()}
          loading={busy} loadingLabel={ru ? "Создаём…" : "Creating…"}>{ru ? "Создать кейс с отчётом" : "Create a case with the report"}</Button>
        {createdLink}
      </form>}
      {!source && !graphLibrary && <dialog ref={newCase} aria-labelledby={newCaseTitle} onCancel={event => { event.preventDefault(); closeNewCase(); }}
        className="m-auto w-[min(28rem,calc(100%-2rem))] overscroll-contain rounded-card border border-rule bg-surface p-6 text-ink shadow-pop backdrop:bg-ink/40">
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); void create(); }}>
          <h2 id={newCaseTitle} className="type-h2">{ru ? "Новый кейс" : "New case"}</h2>
          {titleField}
          {askTitle && message && <Notice kind="warn" live>{message}</Notice>}
          {createdLink}
          <div className="flex flex-wrap justify-end gap-3">
            <Button disabled={busy} onClick={closeNewCase}>{ru ? "Отмена" : "Cancel"}</Button>
            <Button type="submit" variant="primary" disabled={Boolean(createdCase) || !title.trim()}
              loading={busy} loadingLabel={ru ? "Создаём…" : "Creating…"}>{ru ? "Создать кейс" : "Create case"}</Button>
          </div>
        </form>
      </dialog>}
      {message && !askTitle && <div className="lg:col-span-2"><Notice kind="warn" live>{message}</Notice></div>}
    </div>
  );
}
