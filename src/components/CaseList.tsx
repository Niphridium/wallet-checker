"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { GraphLibraryOverview } from "@/components/GraphLibraryOverview";
import { GraphLibraryThumbnail } from "@/components/GraphLibraryThumbnail";
import { Button, buttonClass } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { ownerJson } from "@/lib/api/client";
import { graphLibraryFocusQuery, graphListPath, graphSearchModes, readGraphSearch, withGraphReturn, type GraphLibraryItem, type GraphLibrarySearch, type GraphSearchMode } from "@/lib/cases/graph-library";
import { CASE_LIMITS, type CaseListItem, type CaseSnapshot } from "@/lib/cases/model";
import { reportSourceQuery, type CaseReportSource } from "@/lib/cases/report-source";
import { casePath, savedGraphPath, statusText } from "@/lib/cases/workspace-text";
import { chainLabel } from "@/lib/chains/chain";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";

export type SignedProps = { token: string; lang: Lang; source?: CaseReportSource };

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
        setMessage(ru ? "Кейс со снимком уже создан." : "A case with this snapshot was already created.");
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

  return (
    <div className={graphLibrary ? "space-y-4" : "grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]"}>
      {graphLibrary && <div className="flex flex-wrap gap-2">
        <a className={buttonClass("primary", "sm")} href={withGraphReturn(href(`/graphs/new${source ? `?${reportSourceQuery(source)}` : ""}`, lang), query)}>
          {ru ? "Новый граф" : "New graph"}
        </a>
        <a className={buttonClass("secondary", "sm")} href={withGraphReturn(href("/graphs/new?import=1", lang), query)}>{ru ? "Импорт из JSON" : "Import from JSON"}</a>
      </div>}
      {graphLibrary && !source && <GraphLibraryOverview lang={lang} token={token} search={query} />}
      {reportQuery && <section className="rounded-md border border-rule bg-surface min-w-0 space-y-2 p-4 lg:col-span-2" aria-label={ru ? "Исходный снимок" : "Source snapshot"}>
        {report ? <>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="rounded-md border border-rule px-2 py-0.5 font-medium">{chainLabel(report.chain)}</span>
            <span className="min-w-0 break-all font-mono">{report.address}</span>
          </p>
          <p className="text-sm text-ink-soft">
            {ru ? "Проверка от" : "Checked on"}{" "}<time dateTime={report.checkedAt}>{fmtDateTime(report.checkedAt, lang, true)} UTC</time>
          </p>
          <p className="text-sm text-ink-soft">
            {ru ? "Выберите кейс или создайте новый. В него попадут адрес и переводы из этого снимка."
              : "Choose a case or create one. The case will include the address and transfers from this snapshot."}
          </p>
        </> : reportError ? <>
          <p className="text-sm text-warn-text" role="alert">{statusText(new Error(reportError), ru)}</p>
          {reportError !== "snapshot_missing" && <Button size="sm" onClick={() => {
            setReportError("");
            setReportAttempt(value => value + 1);
          }}>{ru ? "Повторить загрузку снимка" : "Reload snapshot"}</Button>}
        </> : <p role="status" className="text-sm text-ink-soft">{ru ? "Загружаем снимок…" : "Loading snapshot…"}</p>}
      </section>}
      <section className="rounded-md border border-rule bg-surface p-5">
        {graphLibrary ? (
          <div className="space-y-3">
            <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); search(filter.trim(), searchMode, 0); }}>
              <label className="min-w-0 flex-1 basis-52 text-sm">{ru ? "Поиск графа" : "Find a graph"}
                <Input className="mt-2 block w-full" value={filter} maxLength={CASE_LIMITS.title}
                  placeholder={ru ? "Название, подпись, организация, адрес или хеш" : "Name, label, entity, address or hash"}
                  onChange={event => setFilter(event.target.value)} />
              </label>
              <label className="text-sm">{ru ? "Искать по" : "Search by"}
                <Select className="mt-2 block w-full" value={searchMode} onChange={event => setSearchMode(event.target.value as GraphSearchMode)}>
                  {graphSearchModes.map(mode => <option key={mode} value={mode}>{(ru
                    ? { auto: "Авто", title: "Название", label: "Метка узла", entity: "Лицо или организация", address: "Адрес", transaction: "Хеш транзакции" }
                    : { auto: "Auto", title: "Name", label: "Node label", entity: "Entity", address: "Address", transaction: "Transaction hash" })[mode]}</option>)}
                </Select>
              </label>
              <Button type="submit" size="sm" disabled={loading}>{ru ? "Найти" : "Search"}</Button>
              {(query.q || query.page > 0 || query.mode !== "auto") && <Button size="sm"
                onClick={() => search("", "auto", 0)}>{ru ? "Сбросить поиск" : "Clear search"}</Button>}
            </form>
            <a className="text-sm text-brand underline" href={href("/address-history", lang)}>{ru ? "Найти графы и другие упоминания по адресу" : "Find graphs and other mentions by address"}</a>
          </div>
        ) : <h2 className="text-xl font-semibold">{ru ? "Мои кейсы" : "My cases"}</h2>}
        {!source && !graphLibrary && <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={archived} onChange={event => { setLoading(true); setArchived(event.target.checked); }} />
          {ru ? "Открыть архив" : "Browse archive"}
        </label>}
        {source && !graphLibrary && Boolean(items?.length) && <label className="mt-3 block text-sm">
          {ru ? "Найти кейс по названию" : "Find a case by name"}
          <Input className="mt-2 block w-full" type="search" value={filter} maxLength={CASE_LIMITS.title} onChange={event => setFilter(event.target.value)} />
        </label>}
        {loading && <p className="mt-3 text-ink-soft" role="status">{ru ? "Загрузка…" : "Loading…"}</p>}
        {!loading && items?.length === 0 && <p className="mt-3 text-ink-soft">
          {graphLibrary
            ? query.q ? (ru ? "Подходящие графы не найдены." : "No matching graphs.") : (ru ? "Создайте граф, чтобы сохранить адреса и связи в кейсе." : "Create a graph to save addresses and connections in a case.")
            : archived ? (ru ? "Архив пуст." : "The archive is empty.") : (ru ? "Кейсов пока нет." : "No cases yet.")}
        </p>}
        {!loading && caseFilter && visibleItems?.length === 0 && <p className="mt-3 text-sm text-ink-soft" role="status">
          {ru ? "Кейсов с таким названием нет." : "No cases match that name."}
        </p>}
        <ul className="mt-2 divide-y divide-rule">
          {!loading && visibleItems?.map(item => (
            <li key={item.id} className={graphLibrary ? "relative grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 rounded-lg px-2 py-3 hover:bg-surface-2 focus-within:bg-surface-2 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4" : "py-3"}>
              {graphLibrary && <GraphLibraryThumbnail preview={item.preview} ru={ru} />}
              <div className="min-w-0">
                {source && !graphLibrary ? <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 break-words font-medium">{item.title}</span>
                  <Button size="sm" disabled={!report || busy || Boolean(attaching) || item.closed} onClick={() => void attach(item.id)}
                    aria-label={ru ? `Добавить в кейс «${item.title}»` : `Add to case “${item.title}”`}>
                    {attaching === item.id ? (ru ? "Добавляем…" : "Adding…") : (ru ? "Добавить" : "Add")}
                  </Button>
                </div> : <a className={`break-words font-medium text-brand underline ${graphLibrary ? "after:absolute after:inset-0 after:rounded-lg" : ""}`} href={withGraphReturn(item.match
                  ? `${casePath(lang, item.id)}?${new URLSearchParams({ version: String(item.match.version), ...Object.fromEntries(graphLibraryFocusQuery(item.match)) })}#case-${item.match.section}`
                  : casePath(lang, item.id) + (source ? `?${reportSourceQuery(source)}` : "") + (graphLibrary && item.nodes ? "#case-graph" : ""), graphLibrary ? query : undefined)}>{item.title}</a>}
                <p className="mt-1 text-sm text-ink-soft">{item.closed && (ru ? "Закрыт · " : "Closed · ")}{ru ? "Версия" : "Version"} {item.match?.version ?? item.current_version}
                  {item.updated_at && <> · {fmtDateTime(item.updated_at, lang)} UTC</>}
                  {item.match && item.match.version < item.current_version && (ru ? ` · Текущая версия ${item.current_version}` : ` · Current version ${item.current_version}`)}
                </p>
                {item.match && item.match.kind !== "title" && <p className="break-words text-sm text-ink-soft">
                  {item.match.nameKind === "entity" ? (ru ? "Лицо или организация" : "Entity")
                    : item.match.nameKind === "label" ? (ru ? "Метка узла" : "Node label")
                    : item.match.kind === "node" ? (ru ? "Заметка к переводу" : "Transfer note")
                    : item.match.kind === "address" ? (ru ? "Адрес" : "Address") : (ru ? "Хеш транзакции" : "Transaction hash")}
                  {item.match.name ? ` · ${item.match.name}` : ` · ${item.match.chains.map(chain => chainLabel(chain)).join(" / ")}`}
                  {item.match.section === "evidence" && (ru ? " · В доказательствах" : " · In evidence")}
                </p>}
                {graphLibrary && <p className="text-sm text-ink-soft">{item.nodes} {ru ? "узл." : item.nodes === 1 ? "node" : "nodes"} · {item.edges} {ru ? "связ." : item.edges === 1 ? "edge" : "edges"}</p>}
              </div>
            </li>
          ))}
        </ul>
        {graphLibrary && (query.page > 0 || more) && <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-soft">{ru ? "Страница" : "Page"} {query.page + 1}</span>
          <Button size="sm" disabled={loading || query.page === 0} onClick={() => search(query.q, query.mode, query.page - 1)}>{ru ? "Назад" : "Previous"}</Button>
          <Button size="sm" disabled={loading || !more || query.page >= 1000} onClick={() => search(query.q, query.mode, query.page + 1)}>{ru ? "Далее" : "Next"}</Button>
        </div>}
      </section>
      {!graphLibrary && <form className="rounded-md border border-rule bg-surface p-5" onSubmit={event => { event.preventDefault(); void create(); }}>
        <label className="block font-medium">{ru ? "Название нового кейса" : "New case name"}
          <Input className="mt-2 block w-full" value={title} maxLength={CASE_LIMITS.title} onChange={event => setTitle(event.target.value)} required />
        </label>
        <Button type="submit" variant="primary" size="sm" className="mt-4" disabled={Boolean(reportQuery && !report) || busy || Boolean(attaching) || Boolean(createdCase) || !title.trim()}>{source
          ? (ru ? "Создать и добавить снимок" : "Create and attach snapshot") : (ru ? "Создать кейс" : "Create case")}</Button>
        {createdCase && <a className="mt-4 block text-sm text-brand underline" href={savedGraphPath(lang, createdCase, 1)}>
          {ru ? "Открыть созданный кейс" : "Open the created case"}
        </a>}
      </form>}
      {message && <p className="text-sm text-warn-text lg:col-span-2" role="status">{message}</p>}
    </div>
  );
}
