"use client";

import { Plus, RotateCw, Save } from "lucide-react";
import { TravelCaseBacklinks } from "./TravelCaseLinks";
import { GraphEntityPicker } from "./AddressEntities";

import { edgeAmount } from "@/lib/risk/graph-transfer-filter";
import { loadGraphHistory } from "@/lib/cases/load-graph-history";

import { useCallback, useEffect, useEffectEvent, useMemo, useReducer, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { GraphLibraryOverview } from "./GraphLibraryOverview";
import { GraphLibraryThumbnail } from "./GraphLibraryThumbnail";
import { CasePaths } from "@/components/CasePaths";
import { requestCases, retryAfterDelay } from "@/lib/cases/browser-request";
import { CaseAssistant } from "@/components/CaseAssistant";
import { CaseConclusion } from "@/components/CaseConclusion";
import { caseReviewStatusText, reviewGraphAnchor } from "@/lib/cases/review";
import { CaseReviews } from "@/components/CaseReviews";
import { CaseDraftComparison } from "@/components/CaseDraftComparison";
import { CASE_ANNOTATION_LIMIT, type CaseAnnotation } from "@/lib/cases/annotations";
import { caseGraphViewsEqual, type CaseGraphView } from "@/lib/cases/graph-view";
import { CaseVersionChanges } from "@/components/CaseVersionChanges";
import { CaseEvidence } from "@/components/CaseEvidence";
import { CaseDeepChecks } from "@/components/CaseDeepChecks";
import { ownProfile, type ProfileAccount } from "@/lib/risk/personal-profile";
import { CaseRiskPreview } from "@/components/CaseRiskPreview";
import { TransferDecisionForm, type TransferDecisionInput } from "./TransferDecisionForm";
import { RelationGraph } from "@/components/RelationGraph";
import {
  GRAPH_ADDRESS_INPUT_LIMIT, captureCaseDraft, caseDraftStorageKey, openBrowserCaseDraft, restoreCaseDraft, sameCaseCheckpoint,
  caseEditRequest, submittedCaseEdit, followingCaseDraft, type SubmittedCaseEdit, type BrowserCaseDraft, type DraftStorageStatus,
} from "@/lib/cases/browser-draft";
import { needsSnapshotBalances, withSavedBalances, type SnapshotBalanceSource, buildCaseGraph, CASE_LIMITS, type CaseAddress, type CaseDocument, type CaseListItem, type CaseNodeView, type CasePosition, type CaseSnapshot, type CaseView, type LifecycleAction } from "@/lib/cases/model";
import { reportSourceQuery, type CaseReportSource } from "@/lib/cases/report-source";
import { canvasMatchIndex, type CanvasMatch } from "@/lib/cases/canvas-search";
import { arrangeCounterparties, buildCaseCanvas, caseAddressConnections, caseBranchAction, savedBitcoinPeers, type SnapshotPeer } from "@/lib/cases/graph-layout";
import { caseGraphHistory, emptyGraphHistory, hasCaseDraftEdits } from "@/lib/cases/graph-history";
import { mergeCaseDraft, type CaseMergeChoices } from "@/lib/cases/merge-draft";
import { copyCaseGraph, graphCopyPath, type GraphImportSource, GRAPH_IMPORT_BYTES, GraphImportAddressError, parseGraphImport } from "@/lib/cases/graph-import";
import { graphListPath, readGraphSearch, withGraphReturn, type GraphLibrarySearch, graphLibraryFocusQuery, graphSearchModes, type GraphLibraryFocus, type GraphLibraryItem, type GraphSearchMode } from "@/lib/cases/graph-library";
import { graphRouteKey, type GraphDraftDocument } from "@/lib/cases/graph-route-input";
import { matchesGraphRoute } from "@/lib/cases/graph-route";
import type { GraphRouteSelection } from "@/lib/risk/graph-indirect";
import type { CasePathInput } from "@/lib/cases/paths";
import { buildCaseReportGraph, shortAddr, type GraphNode, type ReportGraph } from "@/lib/risk/graph";
import type { RiskReport } from "@/lib/risk/types";
import { validateAddress } from "@/lib/chains/address";
import { dossierFilename, DOSSIER_FORMATS, type DossierFormat } from "@/lib/cases/dossier";
import { caseVersionPath } from "@/lib/cases/assistant-location";
import { caseFocusHash, caseSectionFromHash, caseSections, type CaseSection } from "@/lib/cases/evidence";
import type { CaseConclusionInput } from "@/lib/cases/conclusion";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { browserStorage } from "@/lib/storage/browser";

const button = "inline-flex items-center rounded-lg border border-rule px-4 py-2 text-sm hover:border-brand disabled:opacity-50";
const primary = `${button} bg-brand text-brand-ink font-semibold`;
const field = "mt-2 block w-full rounded-lg border border-rule bg-paper px-3 py-2";
const emptyDraft: CaseDocument = { title: "", notes: "", addresses: [], snapshots: [], positions: {} };
type Props = { initialWallet?: CaseAddress; librarySearch?: GraphLibrarySearch; newGraph?: boolean; importGraph?: boolean; copyFrom?: GraphImportSource; url: string; publicKey: string; lang: Lang; id?: string; source?: CaseReportSource; initialVersion?: number; threadId?: string; graphLibrary?: boolean; showInitialPath?: boolean; focus?: GraphLibraryFocus };
type SignedProps = { token: string; lang: Lang; source?: CaseReportSource };

const lifecycleLabels = {
  close: ["Закрыть кейс", "Close case"], reopen: ["Переоткрыть кейс", "Reopen case"],
  archive: ["В архив", "Archive case"], restore: ["Вернуть из архива", "Restore from archive"],
};
const lifecycleHistory = {
  close: ["Кейс закрыт", "Case closed"], reopen: ["Кейс переоткрыт", "Case reopened"],
  archive: ["Перемещён в архив", "Archived"], restore: ["Возвращён из архива", "Restored from archive"],
};

function statusText(error: unknown, ru: boolean): string {
  if (error instanceof GraphImportAddressError) {
    const prefix = ru ? `Адрес №${error.row}` : `Address #${error.row}`;
    if (error.reason === "duplicate") return ru ? `${prefix} повторяет адрес №${error.firstRow}.` : `${prefix} duplicates address #${error.firstRow}.`;
    if (error.reason === "chain") return ru ? `${prefix}: проверьте сеть в файле (TRON или BTC).` : `${prefix}: check the network in the file (TRON or BTC).`;
    return ru ? `${prefix}: проверьте полный адрес в файле.` : `${prefix}: check the full address in the file.`;
  }
  const code = error instanceof Error ? error.message : "";
  switch (code) {
    case "invalid_asset":
      return ru ? "Для TRON доступны переводы USDT, для Bitcoin — BTC." : "Choose USDT for TRON or BTC for Bitcoin.";
    case "invalid_period":
      return ru ? "Проверьте даты периода переводов." : "Check the transfer period dates.";
    case "history_window_limit":
      return ru ? "В пределах лимита страниц не удалось подтвердить историю за выбранный период. Сохранённая история доступна." : "The page limit was reached before history for this period could be confirmed. Your saved history is available.";
    case "history_changed":
      return ru ? "История сети изменилась. Сохранённую часть можно открыть. Для актуальной истории запустите новую проверку." : "Chain history changed. The stopped result is available. Start a new check for current history.";
    case "history_rate_limit":
      return ru ? "Источник ограничил частоту запросов (HTTP 429). Сбор остановлен. Через несколько секунд можно повторить запрос за тот же период." : "The source rate-limited requests (HTTP 429). Collection stopped. You can retry the same period after a short wait.";
    case "timeout":
      return ru ? "Время сбора истекло. Автоматические попытки закончились. Можно повторить проверку." : "Collection timed out. Automatic attempts ended. You can start another check.";
    case "history_unavailable":
      return ru ? "Не удалось получить продолжение истории. Сохранённая часть доступна. Повторите позже." : "Could not retrieve more history. The stopped result is available. Try again later.";
    case "case_locked":
      return ru ? "Кейс доступен для чтения. Для правок верните его из архива или переоткройте." : "This case is read-only. Restore or reopen it to edit.";
    case "collection_active":
      return ru ? "Идёт сбор данных. Изменить статус можно после окончания проверки." : "Collection is active. Change the status once the check finishes.";
    case "invalid_transition":
      return ru ? "Статус кейса уже изменился. Обновите страницу." : "The case status has changed. Reload the page.";
    case "conflict":
      return ru ? "На сервере есть более свежая версия. Ваши правки остались в черновике." : "A newer version exists on the server. Your edits are still in the draft.";
    case "invalid_address":
      return ru ? "Проверьте адреса TRON и BTC." : "Check the TRON and BTC addresses.";
    case "invalid_hash":
      return ru ? "Введите полный хеш транзакции из 64 шестнадцатеричных символов." : "Enter the full 64-character hexadecimal transaction hash.";
    case "import_format":
      return ru ? "Выберите JSON-досье или файл черновика Wallet Checker." : "Choose a Wallet Checker JSON dossier or draft file.";
    case "import_size":
      return ru ? "JSON-файл должен быть не больше 8 МБ." : "The JSON file must be at most 8 MB.";
    case "case_limit":
      return ru ? "Достигнут лимит адресов или приложенных проверок." : "The case has reached its address or attached check limit.";
    case "deep_check_limit":
      return ru ? "В кейсе достигнут лимит глубоких проверок." : "This case has reached its deep check limit.";
    case "jobs_limit":
      return ru ? "Уже запущены четыре глубокие проверки. Дождитесь окончания одной из них." : "Four deep checks are already active. Wait for one to finish.";
    case "deep_check_active":
      return ru ? "Этот адрес уже проверяется. Статус появится здесь." : "This address is already being checked. Its status will appear here.";
    case "timeout":
      return ru ? "Истекло время выполнения. Можно запустить проверку снова." : "The check timed out. You can run it again.";
    case "path_missing":
      return ru ? "Этот путь не найден в текущей версии кейса." : "This path was not found in the current case version.";
    case "invalid_path_criteria":
      return ru ? "Проверьте актив, период и сумму для поиска пути." : "Check the asset, dates and amount for the path search.";
    case "path_limit":
      return ru ? "В кейсе достигнут лимит сохранённых путей." : "This case has reached its saved path limit.";
    case "receipt_mismatch":
      return ru ? "Сохранённые строки не удалось однозначно сопоставить с событиями успешной транзакции. Версия кейса сохранена без изменений." : "The saved rows could not be matched uniquely to a successful transaction. The case version is unchanged.";
    case "receipt_unavailable":
      return ru ? "TronGrid не вернул доступное подтверждение. Повторите позже." : "A receipt could not be retrieved from TronGrid. Try again later.";
    case "receipt_limit":
      return ru ? "В кейсе уже сохранено 40 подтверждений." : "This case already has 40 saved receipts.";
    case "package_size":
      return ru ? "Пакет превышает лимит скачивания. Используйте отдельные форматы досье." : "The package exceeds the download limit. Use the individual dossier formats.";
    case "case_size":
      return ru ? "Результат превышает доступный объём хранения в кейсе." : "This result exceeds the remaining storage space in the case.";
    case "rate_limit":
      return ru ? "Слишком много запросов. Повторите через минуту." : "Too many requests. Try again in a minute.";
    case "stream_interrupted":
      return ru ? "Связь прервалась. Повторите запуск для того же адреса, чтобы проверить, сохранился ли результат." : "The connection was interrupted. Retry the same address to check whether the result was saved.";
    case "snapshot_missing":
      return ru ? "Снимок проверки не найден или уже истёк." : "The check snapshot was not found or has expired.";
    case "invalid_case":
      return ru ? "Проверьте название, длину заметок и количество адресов." : "Check the title, note length and number of addresses.";
    case "not_found":
      return ru ? "Кейс или версия не найдены." : "Case or version not found.";
    case "sign_in":
      return ru ? "Войдите в аккаунт заново." : "Sign in to your account again.";
    default:
      return ru ? "Действие не выполнено. Попробуйте ещё раз." : "The action failed. Please try again.";
  }
}

function confirmedSaveText(version: number, current: number, ru: boolean) {
  if (version === current) return ru ? `Версия ${version} сохранена.` : `Version ${version} saved.`;
  return ru ? `Версия ${version} сохранена. Открыта актуальная версия ${current}.`
    : `Version ${version} saved. Showing the current version ${current}.`;
}

function casePath(lang: Lang, id?: string) {
  return href(`/cases${id ? `/${id}` : ""}`, lang);
}

function savedGraphPath(lang: Lang, id: string, version: number) {
  return `${casePath(lang, id)}?version=${version}#case-graph`;
}

export function CasesWorkspace({ initialWallet, url, publicKey, lang, id, source, initialVersion, threadId, graphLibrary, librarySearch, showInitialPath, newGraph, importGraph, copyFrom, focus }: Props) {
  const client = browserStorage(url, publicKey);
  const [session, setSession] = useState<Session | null>();
  const ru = lang === "ru";

  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, current) => setSession(current));
    return () => data.subscription.unsubscribe();
  }, [client]);

  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const fragment = caseFocusHash(window.location.hash);
    const next = id && initialVersion ? withGraphReturn(`${href(caseVersionPath(id, initialVersion, threadId), lang)}${showInitialPath ? "&trace=1" : ""}${focus ? `&${graphLibraryFocusQuery(focus)}` : ""}${fragment || (showInitialPath ? "#deep-check" : "#case-graph")}`, librarySearch)
      : id ? withGraphReturn(casePath(lang, id) + (showInitialPath ? "?trace=1" : "") + fragment, librarySearch)
      : graphLibrary ? href(graphListPath(librarySearch ?? readGraphSearch({}), source && reportSourceQuery(source)), lang)
      : newGraph ? withGraphReturn(href(copyFrom ? graphCopyPath(copyFrom) : "/graphs/new" + (importGraph ? "?import=1" : source ? "?" + reportSourceQuery(source) : initialWallet ? "?address=" + initialWallet.address : ""), lang), librarySearch)
      : source && !id ? href(`/cases?${reportSourceQuery(source)}`, lang) : undefined;
    return <a className={button} href={`${href("/account", lang)}${next ? `?next=${encodeURIComponent(next)}` : ""}`}>
      {ru ? "Войти через личный кабинет" : "Sign in through your account"}
    </a>;
  }

  if (newGraph) return <CaseEditor account={{ url, publicKey, owner: session.user.id }} initialWallet={initialWallet} key={`${session.user.id}:new-graph:${copyFrom ? graphCopyPath(copyFrom) : importGraph ? "import" : source ? reportSourceQuery(source) : initialWallet?.address ?? ""}`}
    token={session.access_token} ownerId={session.user.id} lang={lang} source={source} importGraph={importGraph} copyFrom={copyFrom} librarySearch={librarySearch} />;
  return id
    ? <CaseEditor account={{ url, publicKey, owner: session.user.id }} key={`${session.user.id}:${id}:${initialVersion ?? "current"}:${focus?.kind ?? ""}:${focus?.value ?? ""}`} id={id}
      token={session.access_token} ownerId={session.user.id} lang={lang} source={source} initialVersion={initialVersion} threadId={threadId} librarySearch={librarySearch} showInitialPath={showInitialPath} focus={focus} />
    : <CaseList key={`${session.user.id}:${source ? reportSourceQuery(source) : ""}:${librarySearch ? graphListPath(librarySearch) : ""}`} token={session.access_token} lang={lang} source={source} initialSearch={librarySearch} graphLibrary={graphLibrary} />;
}

function CaseList({ token, lang, source, graphLibrary, initialSearch }: SignedProps & { graphLibrary?: boolean; initialSearch?: GraphLibrarySearch }) {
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
    void requestCases<{ snapshot: CaseSnapshot }>(`/api/cases/report?${reportQuery}`, token, { signal: controller.signal })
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
    requestCases<{ cases?: CaseListItem[]; graphs?: ListItem[]; more?: boolean }>(path, token, { signal: controller.signal })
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
      const { id, version } = await requestCases<{ id: string; version: number }>("/api/cases", token, {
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
      const { version } = await requestCases<{ version: number }>(`/api/cases/${id}/report`, token, {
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
        <a className={primary} href={withGraphReturn(href(`/graphs/new${source ? `?${reportSourceQuery(source)}` : ""}`, lang), query)}>
          {ru ? "Новый граф" : "New graph"}
        </a>
        <a className={button} href={withGraphReturn(href("/graphs/new?import=1", lang), query)}>{ru ? "Импорт из JSON" : "Import from JSON"}</a>
      </div>}
      {graphLibrary && !source && <GraphLibraryOverview lang={lang} token={token} search={query} />}
      {reportQuery && <section className="glass min-w-0 space-y-2 rounded-xl p-4 lg:col-span-2" aria-label={ru ? "Исходный снимок" : "Source snapshot"}>
        {report ? <>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="rounded-md border border-rule px-2 py-0.5 font-medium">{report.chain === "tron" ? "TRON" : "BTC"}</span>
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
          <p className="text-sm text-warn" role="alert">{statusText(new Error(reportError), ru)}</p>
          {reportError !== "snapshot_missing" && <button type="button" className={button} onClick={() => {
            setReportError("");
            setReportAttempt(value => value + 1);
          }}>{ru ? "Повторить загрузку снимка" : "Reload snapshot"}</button>}
        </> : <p role="status" className="text-sm text-ink-soft">{ru ? "Загружаем снимок…" : "Loading snapshot…"}</p>}
      </section>}
      <section className="glass rounded-xl p-5">
        {graphLibrary ? (
          <div className="space-y-3">
            <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); search(filter.trim(), searchMode, 0); }}>
              <label className="min-w-0 flex-1 basis-52 text-sm">{ru ? "Поиск графа" : "Find a graph"}
                <input className={field} value={filter} maxLength={CASE_LIMITS.title}
                  placeholder={ru ? "Название, подпись, организация, адрес или хеш" : "Name, label, entity, address or hash"}
                  onChange={event => setFilter(event.target.value)} />
              </label>
              <label className="text-sm">{ru ? "Искать по" : "Search by"}
                <select className={field} value={searchMode} onChange={event => setSearchMode(event.target.value as GraphSearchMode)}>
                  {graphSearchModes.map(mode => <option key={mode} value={mode}>{(ru
                    ? { auto: "Авто", title: "Название", label: "Метка узла", entity: "Лицо или организация", address: "Адрес", transaction: "Хеш транзакции" }
                    : { auto: "Auto", title: "Name", label: "Node label", entity: "Entity", address: "Address", transaction: "Transaction hash" })[mode]}</option>)}
                </select>
              </label>
              <button className={button} disabled={loading}>{ru ? "Найти" : "Search"}</button>
              {(query.q || query.page > 0 || query.mode !== "auto") && <button type="button" className={button}
                onClick={() => search("", "auto", 0)}>{ru ? "Сбросить поиск" : "Clear search"}</button>}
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
          <input className={field} type="search" value={filter} maxLength={CASE_LIMITS.title} onChange={event => setFilter(event.target.value)} />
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
                  <button type="button" className={button} disabled={!report || busy || Boolean(attaching) || item.closed} onClick={() => void attach(item.id)}
                    aria-label={ru ? `Добавить в кейс «${item.title}»` : `Add to case “${item.title}”`}>
                    {attaching === item.id ? (ru ? "Добавляем…" : "Adding…") : (ru ? "Добавить" : "Add")}
                  </button>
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
                  {item.match.name ? ` · ${item.match.name}` : ` · ${item.match.chains.map(chain => chain === "bitcoin" ? "BTC" : "TRON").join(" / ")}`}
                  {item.match.section === "evidence" && (ru ? " · В доказательствах" : " · In evidence")}
                </p>}
                {graphLibrary && <p className="text-sm text-ink-soft">{item.nodes} {ru ? "узл." : item.nodes === 1 ? "node" : "nodes"} · {item.edges} {ru ? "связ." : item.edges === 1 ? "edge" : "edges"}</p>}
                {graphLibrary && (item.review
                  ? <a className="relative z-[1] mt-2 inline-flex min-h-9 items-center text-sm text-brand underline"
                    href={withGraphReturn(href(`/review/case?id=${item.review.id}#${reviewGraphAnchor}`, lang), query)}>
                    {ru ? "Рецензия" : "Review"} · {caseReviewStatusText[item.review.status][lang]}
                  </a>
                  : <p className="mt-1 text-xs text-ink-soft">{ru ? "Версия без рецензии" : "No review for this version"}</p>)}
              </div>
            </li>
          ))}
        </ul>
        {graphLibrary && (query.page > 0 || more) && <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-soft">{ru ? "Страница" : "Page"} {query.page + 1}</span>
          <button className={button} disabled={loading || query.page === 0} onClick={() => search(query.q, query.mode, query.page - 1)}>{ru ? "Назад" : "Previous"}</button>
          <button className={button} disabled={loading || !more || query.page >= 1000} onClick={() => search(query.q, query.mode, query.page + 1)}>{ru ? "Далее" : "Next"}</button>
        </div>}
      </section>
      {!graphLibrary && <form className="glass rounded-xl p-5" onSubmit={event => { event.preventDefault(); void create(); }}>
        <label className="block font-medium">{ru ? "Название нового кейса" : "New case name"}
          <input className={field} value={title} maxLength={CASE_LIMITS.title} onChange={event => setTitle(event.target.value)} required />
        </label>
        <button className={`${primary} mt-4`} disabled={Boolean(reportQuery && !report) || busy || Boolean(attaching) || Boolean(createdCase) || !title.trim()}>{source
          ? (ru ? "Создать и добавить снимок" : "Create and attach snapshot") : (ru ? "Создать кейс" : "Create case")}</button>
        {createdCase && <a className="mt-4 block text-sm text-brand underline" href={savedGraphPath(lang, createdCase, 1)}>
          {ru ? "Открыть созданный кейс" : "Open the created case"}
        </a>}
      </form>}
      {message && <p className="text-sm text-warn lg:col-span-2" role="status">{message}</p>}
    </div>
  );
}

function snapshotFromInput(input: string): string {
  const value = input.trim();
  return value.match(/\/report\/([a-f0-9-]{36})(?:[/?#]|$)/)?.[1] ?? value;
}

function subscribeToCaseHash(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

function CaseEditor({ account, initialWallet, token, ownerId, lang, source, id, initialVersion, threadId, librarySearch, showInitialPath, importGraph, copyFrom, focus }: SignedProps & {
  account: ProfileAccount; initialWallet?: CaseAddress; ownerId: string; id?: string; librarySearch?: GraphLibrarySearch; initialVersion?: number; threadId?: string; showInitialPath?: boolean; importGraph?: boolean; copyFrom?: GraphImportSource; focus?: GraphLibraryFocus;
}) {
  const ru = lang === "ru";
  const router = useRouter();
  const endpoint = id ? `/api/cases/${id}` : "/api/cases";
  const creationId = useRef<string | null>(null);
  const graphRequestRunning = useRef(false);
  const [findingLinks, setFindingLinks] = useState(false);
  const groupRequest = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => groupRequest.current?.abort(), []);
  const draftRouteList = useRef<HTMLDetailsElement>(null);
  const graphSection = useRef<HTMLElement>(null);
  const hash = useSyncExternalStore(subscribeToCaseHash, () => window.location.hash, () => "");
  const section = id ? caseSectionFromHash(caseFocusHash(hash), showInitialPath) : "graph";
  const [importPreview, setImportPreview] = useState<{ name: string; source?: GraphImportSource; document: CaseDocument }>();
  const [naming, setNaming] = useState(false);
  const [current, setCurrent] = useState<CaseView>();
  const [requestedPreview, setPreview] = useState<CaseView>();
  const locked = Boolean(current?.item.closed || current?.item.archived);
  const preview = requestedPreview ?? (locked ? current : undefined);
  const [lifecycleError, setLifecycleError] = useState("");
  const [searchPreview, setSearchPreview] = useState<{ scope: string; focus: GraphLibraryFocus }>();
  const [peerPreview, setPeerPreview] = useState<{ scope: string; choice: SnapshotPeer }>();
  const [pathSelection, setPathSelection] = useState<{ scope: string; id?: string }>();
  const [graphHistory, updateGraphHistory] = useReducer(caseGraphHistory, emptyGraphHistory);
  const working = graphHistory.draft;
  const draft = working?.document;
  const addresses = working?.addressText ?? "";
  const [newAddress, setNewAddress] = useState("");
  const attemptedAddresses = useRef(new Set<string>());
  const retryOnReconnect = useRef(new Set<string>());
  const connectionGeneration = useRef(0);
  const [checkRetryAt, setCheckRetryAt] = useState<number>();
  // A queued effect can run before React renders the response to the previous request.
  const graphBlockedUntil = useRef(0);
  const [retryStopped, setRetryStopped] = useState(false);
  const offlineGraphMessage = ru ? "Нет сети. Загрузка переводов продолжится при подключении."
    : "Offline. Transfers will load when the connection returns.";
  const [addressMessage, setAddressMessage] = useState("");
  const [checkingAddress, setCheckingAddress] = useState<string>();
  const [snapshot, setSnapshot] = useState(id && source?.kind === "check" ? source.id : "");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<{ scope: string; manifest: string; archive: string }>();
  const [exporting, setExporting] = useState<DossierFormat>();
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [downloadableAfterFailure, setDownloadableAfterFailure] = useState(false);
  const [loadRevision, setLoadRevision] = useState(0);
  const [restored, setRestored] = useState(false);
  const [olderDraft, setOlderDraft] = useState<BrowserCaseDraft>();
  const [comparison, setComparison] = useState<{ base: CaseView; local: GraphDraftDocument; latest: CaseView }>();
  const [mergeChoices, setMergeChoices] = useState<CaseMergeChoices>({});
  const [mergeAddressText, setMergeAddressText] = useState<string>();
  const [mergeAttachmentText, setMergeAttachmentText] = useState<string>();
  const [createdElsewhere, setCreatedElsewhere] = useState<string>();
  const [draftStatus, setDraftStatus] = useState<{ status: DraftStorageStatus; at: string }>();
  const submittedEdit = useRef<SubmittedCaseEdit | undefined>(undefined);
  const [needsRetry, setNeedsRetry] = useState(false);
  const draftStore = useRef<ReturnType<typeof openBrowserCaseDraft>>(null);
  const pendingDraft = useRef<BrowserCaseDraft | undefined>(undefined);
  const latestStored = useRef<BrowserCaseDraft | undefined>(undefined);
  const sourceQuery = source ? reportSourceQuery(source) : "";
  const draftKey = caseDraftStorageKey(ownerId, id ?? (copyFrom ? graphCopyPath(copyFrom) : importGraph ? "new:import" : initialWallet ? `new:wallet:${initialWallet.address}` : `new:${sourceQuery}`));
  const accept = useCallback((view: CaseView) => {
    setCurrent(view);
    updateGraphHistory({ type: "reset", document: view.document });
    setPreview(undefined);
    setConflict(false);
    setComparison(undefined);
  }, []);

  const confirmEdit = useCallback((checkpoint: BrowserCaseDraft, submitted: CaseView, latest: CaseView) => {
    const next = checkpoint.submitted && followingCaseDraft(checkpoint, checkpoint.submitted, submitted.document, submitted.version);
    submittedEdit.current = undefined;
    setNeedsRetry(false);
    pendingDraft.current = next;
    latestStored.current = next;
    accept(latest);
    setNewAddress(next?.fields.nextAddress ?? "");
    setSnapshot(next?.fields.snapshotInput ?? "");
    if (!next) {
      draftStore.current?.clear();
      setDraftStatus(undefined);
      setMessage(confirmedSaveText(submitted.version, latest.version, ru));
      return;
    }
    const status = draftStore.current?.write(next);
    if (status) setDraftStatus({ status, at: next.savedAt });
    if (latest.version > submitted.version) {
      setOlderDraft(next);
      setConflict(true);
    } else {
      updateGraphHistory({ type: "reset", document: restoreCaseDraft(submitted.document, next), addressText: next.fields.addressText });
    }
    setMessage(ru ? `Версия ${submitted.version} подтверждена. Последующие правки сохранены в черновике.`
      : `Version ${submitted.version} confirmed. Your later edits are in the draft.`);
  }, [accept, ru]);

  useEffect(() => {
    if (loaded) return;
    const controller = new AbortController();
    const storage = (key: "localStorage" | "sessionStorage") => {
      try { return window[key]; } catch { return undefined; }
    };
    const store = openBrowserCaseDraft(draftKey, { tab: storage("sessionStorage"), browser: storage("localStorage") });
    draftStore.current = store;
    latestStored.current = store.data;
    const savedDraft = store.data;
    function restore(base: CaseDocument) {
      if (!savedDraft) return;
      updateGraphHistory({ type: "reset", document: restoreCaseDraft(base, savedDraft), addressText: savedDraft.fields.addressText });
      setNewAddress(savedDraft.fields.nextAddress);
      setSnapshot(savedDraft.fields.snapshotInput);
      setNaming(savedDraft.fields.naming);
      creationId.current = savedDraft.creationId ?? null;
      submittedEdit.current = savedDraft.submitted;
      setNeedsRetry(Boolean(savedDraft.submitted));
      setRestored(true);
      if (store.status) setDraftStatus({ status: store.status, at: savedDraft.savedAt });
    }
    async function open() {
      if (id) {
        const view = await requestCases<CaseView>(endpoint, token, { signal: controller.signal });
        const selected = initialVersion
          ? initialVersion === view.version ? view
            : await requestCases<CaseView>(`${endpoint}?version=${initialVersion}`, token, { signal: controller.signal })
          : undefined;
        if (controller.signal.aborted) return;
        accept(view);
        if (selected) setPreview(selected);
        if (savedDraft?.baseVersion === view.version) restore(view.document);
        else if (savedDraft) {
          const target = savedDraft.baseVersion + 1;
          const attempt = savedDraft.submitted?.attemptId ?? savedDraft.attemptId;
          const submitted = attempt && view.version >= target
            ? view.version === target ? view : await requestCases<CaseView>(`${endpoint}?version=${target}`, token, { signal: controller.signal })
            : undefined;
          if (controller.signal.aborted) return;
          const receipt = submitted?.document.editReceipt;
          if (submitted && receipt && receipt.version === target && receipt.attemptId === attempt) {
            confirmEdit(savedDraft, submitted, view);
            if (selected) setPreview(selected);
          } else { setOlderDraft(savedDraft); setConflict(true); }
        }
      } else if (savedDraft || copyFrom) {
        const origin = copyFrom ?? savedDraft?.editable.importedFrom;
        const original = origin ? await requestCases<CaseView>(`/api/cases/${origin.caseId}?version=${origin.version}`, token, { signal: controller.signal }) : undefined;
        if (controller.signal.aborted) return;
        const base = original && origin ? copyCaseGraph(original.document, origin) : emptyDraft;
        if (savedDraft) restore(base);
        else updateGraphHistory({ type: "reset", document: { ...base,
          title: (ru ? "Копия · " : "Copy · ").concat(base.title).slice(0, CASE_LIMITS.title) } });
      } else if (sourceQuery) {
        const { snapshot } = await requestCases<{ snapshot: CaseSnapshot }>(`/api/cases/report?${sourceQuery}`, token, { signal: controller.signal });
        if (controller.signal.aborted) return;
        updateGraphHistory({ type: "reset", document: { ...emptyDraft, addresses: [{ address: snapshot.address, chain: snapshot.chain }], snapshots: [snapshot] } });
      } else {
        await Promise.resolve();
        if (controller.signal.aborted) return;
        updateGraphHistory({ type: "reset", document: initialWallet ? { ...emptyDraft, addresses: [initialWallet] } : emptyDraft });
      }
      setLoaded(true);
      setLoadFailed(false);
    }
    void open().catch(error => {
      if (!controller.signal.aborted) {
        setLoadFailed(true);
        setDownloadableAfterFailure(Boolean(savedDraft));
        setMessage(statusText(error, ru));
      }
    });
    return () => controller.abort();
  }, [loaded, loadRevision, id, endpoint, token, accept, confirmEdit, ru, initialVersion, sourceQuery, draftKey, copyFrom, initialWallet]);

  useEffect(() => {
    if (!loaded) return;
    if (!caseFocusHash(hash)) return;
    if (hash === "#case-graph") graphSection.current?.focus({ preventScroll: true });
    const target = window.document.getElementById(hash.slice(1));
    if (target instanceof HTMLDetailsElement) target.open = true;
    target?.scrollIntoView({ block: "start" });
  }, [loaded, hash]);

  const dirty = Boolean(current && working && (hasCaseDraftEdits(working, current.document) || snapshot.trim()));
  const draftFields = useMemo(() => ({ addressText: addresses, nextAddress: newAddress, snapshotInput: snapshot, naming }), [addresses, newAddress, snapshot, naming]);
  const meaningfulDraft = Boolean(draft && (dirty || needsRetry || newAddress.trim() || (!id && (draft.addresses.length || draft.annotations?.length || draft.title.trim() || draft.notes.trim() || naming))));

  const flushDraft = useCallback((showStatus: boolean) => {
    const pending = pendingDraft.current;
    if (!pending || !draftStore.current) return;
    const status = draftStore.current.write(pending);
    if (status !== "unavailable") {
      pendingDraft.current = undefined;
      latestStored.current = pending;
    }
    if (showStatus) setDraftStatus({ status, at: pending.savedAt });
  }, []);

  useEffect(() => {
    if (!loaded || !draft || olderDraft) return;
    if (!meaningfulDraft) {
      pendingDraft.current = undefined;
      latestStored.current = undefined;
      draftStore.current?.clear();
      return;
    }
    const checkpoint = captureCaseDraft(draft, current?.document, current?.version ?? 0, draftFields, creationId.current ?? undefined);
    checkpoint.submitted = submittedEdit.current;
    const previousCheckpoint = latestStored.current;
    if (previousCheckpoint && sameCaseCheckpoint(previousCheckpoint, checkpoint)) {
      pendingDraft.current = undefined;
      return;
    }
    pendingDraft.current = checkpoint;
    const timer = window.setTimeout(() => flushDraft(true), 250);
    return () => window.clearTimeout(timer);
  }, [loaded, draft, meaningfulDraft, olderDraft, current, draftFields, flushDraft]);

  useEffect(() => {
    const flush = () => flushDraft(false);
    const flushWhenHidden = () => { if (window.document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    window.document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.document.removeEventListener("visibilitychange", flushWhenHidden);
      flush();
    };
  }, [flushDraft]);

  function forgetDraft() {
    submittedEdit.current = undefined;
    setNeedsRetry(false);
    pendingDraft.current = undefined;
    latestStored.current = undefined;
    draftStore.current?.clear();
    setRestored(false);
    setOlderDraft(undefined);
    setDraftStatus(undefined);
    setMergeAddressText(undefined);
    setMergeAttachmentText(undefined);
  }

  function exportDraft() {
    const copy = pendingDraft.current ?? latestStored.current;
    if (!copy) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(copy, null, 2)], { type: "application/json" }));
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = `wallet-graph-draft${id ? `-${id}` : ""}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const document = preview?.document ?? draft;
  const graphAddresses = document?.addresses;
  const versionForBalances = preview?.version ?? current?.version;
  const balanceScope = id && versionForBalances ? `${id}/${versionForBalances}` : undefined;
  const [balanceSource, setBalanceSource] = useState<{ scope: string; sources: SnapshotBalanceSource[]; partial: boolean }>();
  const [balanceAttempt, setBalanceAttempt] = useState(0);
  const needsBalances = Boolean(document?.snapshots.some(needsSnapshotBalances));
  useEffect(() => {
    if (!balanceScope || !needsBalances || !token || !id || !versionForBalances) return;
    const controller = new AbortController();
    void requestCases<{ balances: SnapshotBalanceSource[]; partial: boolean }>(`/api/cases/${id}?version=${versionForBalances}&include=balances`,
      token, { signal: controller.signal }).then(({ balances, partial }) => {
      if (!controller.signal.aborted) setBalanceSource({ scope: balanceScope, sources: balances, partial });
    }).catch(() => {
      if (!controller.signal.aborted) setBalanceSource(previous => ({
        scope: balanceScope, sources: previous?.scope === balanceScope ? previous.sources : [], partial: true,
      }));
    });
    return () => controller.abort();
  }, [id, versionForBalances, balanceScope, needsBalances, token, balanceAttempt]);
  const graphSnapshots = useMemo(() => balanceSource && balanceSource.scope === balanceScope && balanceSource.sources.length
    ? document?.snapshots.map(s => withSavedBalances(s, balanceSource.sources)) : document?.snapshots,
    [document?.snapshots, balanceSource, balanceScope]);
  const graphPositions = document?.positions;
  const graphChecks = document?.deepChecks;
  const graphPaths = document?.paths;
  const pathScope = preview ? `version:${preview.version}` : `editing:${current?.version ?? 0}`;
  const highlightedPathId = pathSelection?.scope === pathScope ? pathSelection.id
    : preview?.version === initialVersion && focus ? undefined : document?.graphView?.pathId;
  const selectPath = (id?: string) => setPathSelection({ scope: pathScope, id });
  const highlightedPath = graphPaths?.find(path => path.id === highlightedPathId);
  const versionFocus = preview && preview.version === initialVersion ? focus : undefined;
  const peerScope = JSON.stringify([id, pathScope, graphSnapshots?.map(s => s.id)]);
  const selectedPeer = peerPreview?.scope === peerScope ? peerPreview.choice : undefined;
  const canvasDocument = useMemo(() => graphAddresses && graphSnapshots && graphPositions
    ? { addresses: graphAddresses, snapshots: graphSnapshots, positions: graphPositions, deepChecks: graphChecks, paths: graphPaths }
    : undefined, [graphAddresses, graphSnapshots, graphPositions, graphChecks, graphPaths]);
  const localFocus = searchPreview?.scope === peerScope ? searchPreview.focus : undefined;
  const canvasFocus = localFocus ?? versionFocus;
  const graph = useMemo(() => canvasDocument && buildCaseCanvas(canvasDocument, canvasFocus, selectedPeer),
    [canvasDocument, canvasFocus, selectedPeer]);
  const snapshotSearch = useMemo(() => {
    if (!canvasDocument || !canvasDocument.snapshots.some(s => s.chain === "bitcoin" && s.graph.additionalBitcoinTransfers?.length
      && canvasDocument.addresses.some(wallet => wallet.address === s.address))) return;
    return {
      read: () => buildCaseCanvas(canvasDocument, "allSavedTransfers"),
      reveal: (match: CanvasMatch) => {
        const focus: GraphLibraryFocus = match.txId ? { kind: "transaction", value: match.txId }
          : { kind: "address", value: match.id.slice(2) };
        const resolved = canvasMatchIndex(buildCaseCanvas(canvasDocument, focus, selectedPeer))(match);
        if (resolved) setSearchPreview({ scope: peerScope, focus });
        return resolved;
      },
    };
  }, [canvasDocument, selectedPeer, peerScope]);

  const directLinks = useMemo(() => graph && graphAddresses && graphSnapshots
    ? caseAddressConnections({ addresses: graphAddresses, snapshots: graphSnapshots, deepChecks: graphChecks }, graph) : undefined,
  [graph, graphAddresses, graphSnapshots, graphChecks]);

  async function previewGraphFile(file: File) {
    if (!importGraph || !draft || meaningfulDraft || busy || checkingAddress) return;
    setBusy(true);
    setImportPreview(undefined);
    setMessage("");
    try {
      if (file.size > GRAPH_IMPORT_BYTES) throw new Error("import_size");
      const parsed = await parseGraphImport(await file.text());
      const origin = parsed.source;
      const imported = origin
        ? await requestCases<CaseView>(`/api/cases/${origin.caseId}?version=${origin.version}`, token)
          .then(view => copyCaseGraph(view.document, origin))
          .catch(error => {
            if (error instanceof Error && error.message === "not_found") return parsed.document;
            throw error;
          })
        : parsed.document;
      setImportPreview({ name: file.name, source: origin, document: imported });
    } catch (error) {
      setMessage(statusText(error, ru));
    } finally {
      setBusy(false);
    }
  }

  function addGraphAddresses(wallets: CaseAddress[], source?: CaseSnapshot) {
    updateGraphHistory({ type: "edit", apply: before => {
      const { document, addressText } = before;
      const entries = new Set(addressText.split(/[\s,;]+/).filter(Boolean));
      const placed = new Set(document.addresses.map(entry => entry.address));
      const additions = wallets.filter(wallet => !placed.has(wallet.address));
      const missingText = wallets.filter(wallet => !entries.has(wallet.address));
      let nodeViews = document.nodeViews;
      for (const wallet of wallets) {
        const id = `a:${wallet.address}`;
        const view = nodeViews?.[id];
        if (view?.hidden) nodeViews = { ...nodeViews, [id]: { ...view, hidden: false } };
      }
      return { addressText: missingText.length ? [...entries, ...missingText.map(wallet => wallet.address)].join("\n") : addressText,
        document: { ...document, addresses: additions.length ? [...document.addresses, ...additions] : document.addresses,
          snapshots: source ? [...document.snapshots.filter(item => item.address !== source.address), source] : document.snapshots,
          nodeViews,
        } };
    } });
  }

  async function fetchGraphReport(wallet: CaseAddress, signal?: AbortSignal, allowSaved = true) {
    const generation = connectionGeneration.current;
    if (Date.now() < graphBlockedUntil.current) throw new Error("graph_wait");
    if (!navigator.onLine) {
      retryOnReconnect.current.add(wallet.address);
      throw new Error("graph_network");
    }
    retryOnReconnect.current.delete(wallet.address);
    let result: { id: string; report: RiskReport; fromSaved?: boolean };
    try {
      const loaded = await loadGraphHistory(wallet, () => fetch("/api/check", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ address: wallet.address, lang }), signal,
      }), () => setAddressMessage(ru ? "Источник временно недоступен. Повторяем загрузку переводов…" : "Source temporarily unavailable. Retrying transfer history…"), signal, allowSaved ? () => fetch("/api/cases/report?" + new URLSearchParams({ historyAddress: wallet.address }), {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal,
      }) : undefined);
      if (!loaded.ok && loaded.response.status === 429) {
        const now = Date.now();
        const delay = retryAfterDelay(loaded.response.headers.get("Retry-After"), now);
        if (delay === undefined) throw new Error("rate_limit");
        graphBlockedUntil.current = now + delay;
        setCheckRetryAt(graphBlockedUntil.current);
        setRetryStopped(false);
        throw new Error("graph_wait");
      }
      if (!loaded.ok) throw new Error("graph_source");
      result = loaded.snapshot;
    } catch (error) {
      if (error instanceof TypeError && !signal?.aborted) {
        if (generation === connectionGeneration.current) retryOnReconnect.current.add(wallet.address);
        else attemptedAddresses.current.delete(wallet.address);
        throw new Error("graph_network");
      }
      throw error;
    }
    return result;
  }

  async function connectPlacedAddresses(pending = directLinks?.missing) {
    if (!draft || !pending?.length || !directLinks?.capacity || busy || preview || conflict || graphRequestRunning.current) return;
    const controller = new AbortController();
    graphRequestRunning.current = true;
    groupRequest.current = controller;
    setFindingLinks(true);
    setAddressMessage("");
    let loaded = 0;
    const savedDates: string[] = [];
    const failed: string[] = [];
    let limited = false;
    try {
      for (const [index, wallet] of pending.entries()) {
        if (controller.signal.aborted || !navigator.onLine || loaded >= directLinks.capacity) break;
        attemptedAddresses.current.add(wallet.address);
        setCheckingAddress(wallet.address);
        try {
          const { report, id: snapshotId, fromSaved } = await fetchGraphReport(wallet, controller.signal);
          if (controller.signal.aborted) break;
          const snapshot = { id: snapshotId, ...wallet, checkedAt: report.generatedAt, graph: buildCaseReportGraph(report) };
          updateGraphHistory({ type: "edit", apply: before => {
            const current = before.document;
            if (!current.addresses.some(entry => entry.address === wallet.address) || caseBranchAction(current, wallet.address) !== "load") return before;
            return { ...before, document: { ...current, snapshots: [...current.snapshots, snapshot] } };
          } });
          if (fromSaved) savedDates.push(shortAddr(wallet.address) + " · " + fmtDateTime(report.generatedAt, lang) + " UTC");
          loaded++;
        } catch (error) {
          if (controller.signal.aborted) break;
          if (error instanceof Error && error.message === "graph_wait") {
            for (const waiting of pending.slice(index)) attemptedAddresses.current.delete(waiting.address);
            break;
          }
          if (error instanceof Error && error.message === "rate_limit") { limited = true; break; }
          failed.push(shortAddr(wallet.address));
        }
      }
      if (limited || controller.signal.aborted) {
        for (const wallet of pending) {
          attemptedAddresses.current.add(wallet.address);
          retryOnReconnect.current.delete(wallet.address);
        }
      }
      const messages = [ru ? `Загружено проверок: ${loaded}.` : `Checks loaded: ${loaded}.`];
      if (controller.signal.aborted) messages.push(ru ? "Поиск остановлен." : "Search stopped.");
      if (failed.length) messages.push((ru ? "Не удалось загрузить: " : "Could not load: ") + failed.join(", ") + ".");
      if (savedDates.length) messages.push((ru ? "Из сохранённых отчётов: " : "From saved reports: ") + savedDates.join(", "));
      if (limited) messages.push(statusText(new Error("rate_limit"), ru));
      if (!navigator.onLine && !controller.signal.aborted && !limited) messages.push(offlineGraphMessage);
      setAddressMessage(messages.join(" "));
    } finally {
      groupRequest.current = undefined;
      setFindingLinks(false);
      graphRequestRunning.current = false;
      setCheckingAddress(undefined);
    }
  }

  const connectMissing = useEffectEvent(() => {
    if (!draft || !loaded || section !== "graph" || preview || busy || conflict || createdElsewhere
      || initialVersion || draft.travelRuleDemo || Date.now() < graphBlockedUntil.current || graphRequestRunning.current) return;
    const pending = draft.addresses.filter(wallet => !attemptedAddresses.current.has(wallet.address)
      && caseBranchAction(draft, wallet.address) === "load");
    if (!pending.length || !directLinks?.capacity) return;
    if (!navigator.onLine) { setAddressMessage(offlineGraphMessage); return; }
    void connectPlacedAddresses(pending);
  });

  useEffect(() => {
    function reconnect() {
      connectionGeneration.current++;
      for (const address of retryOnReconnect.current) attemptedAddresses.current.delete(address);
      retryOnReconnect.current.clear();
      connectMissing();
    }
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(connectMissing, 0);
    return () => clearTimeout(timer);
  }, [graphAddresses, graphSnapshots, graphChecks, loaded, section, busy, preview, conflict, checkingAddress, createdElsewhere, checkRetryAt]);

  useEffect(() => {
    if (!checkRetryAt) return;
    const timer = window.setTimeout(() => setCheckRetryAt(current => current === checkRetryAt ? undefined : current),
      Math.max(0, checkRetryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [checkRetryAt]);

  function stopWaitingSearch() {
    for (const wallet of draft?.addresses ?? []) {
      attemptedAddresses.current.add(wallet.address);
      retryOnReconnect.current.delete(wallet.address);
    }
    setRetryStopped(true);
    setAddressMessage(ru ? "Поиск остановлен." : "Search stopped.");
  }

  async function buildAtAddress(input: string, mode: "add" | "paste" | "expand" | "refresh") {
    if (!draft || !input.trim() || busy || graphRequestRunning.current || preview || conflict) return;
    graphRequestRunning.current = true;
    const fromNode = mode === "expand";
    const adding = mode === "add" || mode === "paste";
    setAddressMessage("");
    try {
      const tokens = adding ? input.trim().split(/[\s,;]+/).filter(Boolean) : [input];
      if (tokens.length > 1) {
        if (input.length > GRAPH_ADDRESS_INPUT_LIMIT) {
          setAddressMessage(ru ? "Список слишком длинный. В графе помещается до 40 адресов." : "This list is too long. A graph holds up to 40 addresses.");
          return;
        }
        const wallets = new Map<string, CaseAddress>();
        for (const [index, token] of tokens.entries()) {
          const valid = token.length <= 100 && await validateAddress(token);
          if (!valid || !valid.ok) {
            setAddressMessage(ru ? `Проверьте адрес № ${index + 1}. Список не добавлен.` : `Check address #${index + 1}. The list was not added.`);
            return;
          }
          wallets.set(valid.address, { address: valid.address, chain: valid.chain });
        }
        const combined = new Set([...addresses.split(/[\s,;]+/).filter(Boolean), ...draft.addresses.map(entry => entry.address), ...wallets.keys()]);
        if (combined.size > CASE_LIMITS.addresses) {
          setAddressMessage(ru ? "В графе помещается до 40 адресов. Сократите список." : "A graph holds up to 40 addresses. Shorten the list.");
          return;
        }
        const placedAfter = new Set([...draft.addresses.map(entry => entry.address), ...wallets.keys()]);
        if (draft.snapshots.filter(snapshot => placedAfter.has(snapshot.address)).length > CASE_LIMITS.snapshots) {
          setAddressMessage(statusText(new Error("case_limit"), ru));
          return;
        }
        const batch = [...wallets.values()];
        if (checkRetryAt) setRetryStopped(false);
        const alreadyPlaced = batch.every(wallet => draft.addresses.some(entry => entry.address === wallet.address));
        addGraphAddresses(batch);
        if (mode === "add") setNewAddress(current => current === input ? "" : current);
        setAddressMessage(ru ? `Адресов в списке: ${wallets.size}.` : `Addresses in the list: ${wallets.size}.`);
        if (alreadyPlaced && !checkRetryAt) {
          const pending = batch.filter(wallet => caseBranchAction(draft, wallet.address) === "load");
          if (pending.length) {
            graphRequestRunning.current = false;
            await connectPlacedAddresses(pending);
          }
        } else {
          for (const wallet of batch) attemptedAddresses.current.delete(wallet.address);
        }
        return wallets.keys().next().value;
      }
      const address = tokens.length === 1 && tokens[0].length <= 100 ? await validateAddress(tokens[0]) : { ok: false } as const;
      if (!address.ok) {
        setAddressMessage(ru ? "Проверьте адрес TRON или BTC." : "Check the TRON or BTC address.");
        return;
      }
      const wallet = { address: address.address, chain: address.chain };
      const entries = new Set(addresses.split(/[\s,;]+/).filter(Boolean));
      if ((!entries.has(wallet.address) && entries.size >= CASE_LIMITS.addresses)
        || (!draft.addresses.some(entry => entry.address === wallet.address) && draft.addresses.length >= CASE_LIMITS.addresses)) {
        setAddressMessage(statusText(new Error("case_limit"), ru));
        return;
      }
      const action = mode === "refresh" ? "load" : caseBranchAction(draft, wallet.address);
      const hasSnapshot = draft.snapshots.some(item => item.address === wallet.address);
      const activeSnapshots = draft.snapshots.filter(item => draft.addresses.some(entry => entry.address === item.address));
      if (adding && !draft.addresses.some(entry => entry.address === wallet.address)) {
        const node = `a:${wallet.address}`;
        const onGraph = graph?.edges.some(edge => edge.kind === "transfer" && edge.transactions?.length
          && (edge.source === node || edge.target === node));
        const inSnapshot = draft.snapshots.some(snapshot => snapshot.chain === wallet.chain
          && snapshot.graph.additionalBitcoinTransfers?.some(row => row.peer === wallet.address)
          && draft.addresses.some(entry => entry.address === snapshot.address));
        if (onGraph || inSnapshot) {
          attemptedAddresses.current.delete(wallet.address);
          addGraphAddresses([wallet]);
          if (mode === "add") setNewAddress(current => current === input ? "" : current);
          setAddressMessage(ru ? "Адрес добавлен. Перевод уже есть в материалах графа." : "Address added. The graph already contains transfer evidence.");
          return wallet.address;
        }
      }
      if ((hasSnapshot || action === "load") && activeSnapshots.length >= CASE_LIMITS.snapshots
        && !activeSnapshots.some(item => item.address === wallet.address)) {
        if (adding && !hasSnapshot) addGraphAddresses([wallet]);
        setAddressMessage(statusText(new Error("case_limit"), ru));
        return;
      }
      if (action !== "load") {
        const duplicate = entries.has(wallet.address) && draft.addresses.some(entry => entry.address === wallet.address)
          && !draft.nodeViews?.[`a:${wallet.address}`]?.hidden;
        if (!duplicate) addGraphAddresses([wallet]);
        if (adding && mode !== "paste") setNewAddress(current => current === input ? "" : current);
        setAddressMessage(ru ? "Граф использует сохранённую проверку адреса." : "The graph is using the saved address check.");
        return wallet.address;
      }
      attemptedAddresses.current.add(wallet.address);
      setCheckingAddress(wallet.address);
      try {
        const controller = new AbortController();
        groupRequest.current = controller;
        const { report, id: snapshotId, fromSaved } = await fetchGraphReport(wallet, controller.signal, !hasSnapshot);
        if (mode === "refresh" && report.facts.indexedHistory) {
          const date = fmtDateTime(report.facts.indexedHistory.updatedAt, lang);
          setAddressMessage(ru
            ? `Источник вернул данные из индекса от ${date} UTC. На графе осталась сохранённая проверка.`
            : `The source returned indexed data from ${date} UTC. The graph kept the saved check.`);
          return;
        }
        const snapshot = { id: snapshotId, address: report.address, chain: report.chain, checkedAt: report.generatedAt, graph: buildCaseReportGraph(report) };
        addGraphAddresses([wallet], snapshot);
        if (adding && mode !== "paste") setNewAddress(current => current === input ? "" : current);
        if (fromSaved) {
          setAddressMessage((ru ? `Источник недоступен. Показаны переводы из отчёта от ${fmtDateTime(report.generatedAt, lang)} UTC.` : `Source unavailable. Showing transfers from the report dated ${fmtDateTime(report.generatedAt, lang)} UTC.`));
        } else if (!snapshot.graph.edges.some(edge => edge.kind === "transfer")) {
          setAddressMessage(ru ? "В проверенном окне нет переводов для графа." : "No transfers to plot in the checked window.");
        } else if (mode === "refresh") {
          setAddressMessage(ru ? "Переводы обновлены в черновике графа." : "Transfers updated in the graph draft.");
        } else if (adding) {
          setAddressMessage(ru ? "Связи по переводам добавлены на граф." : "Transfer connections added to the graph.");
        }
        return wallet.address;
      } catch (error) {
        if (adding) {
          addGraphAddresses([wallet]);
          if (error instanceof Error && error.message === "graph_wait") {
            attemptedAddresses.current.delete(wallet.address);
            setRetryStopped(false);
            if (mode === "add") setNewAddress(current => current === input ? "" : current);
            return wallet.address;
          }
          if (error instanceof Error && error.message === "graph_network") {
            if (mode === "add") setNewAddress(current => current === input ? "" : current);
            setAddressMessage(navigator.onLine
              ? (ru ? "Адрес на графе. При восстановлении соединения загрузка повторится." : "Address placed. Transfers will retry when the connection returns.")
              : offlineGraphMessage);
            return wallet.address;
          }
        }
        if (error instanceof Error && error.message === "graph_wait") return;
        setAddressMessage(error instanceof Error && error.message === "rate_limit"
          ? statusText(error, ru)
          : mode === "refresh" ? (ru ? "Обновить переводы не удалось. На графе осталась сохранённая проверка." : "Transfers could not be refreshed. The saved check is still on the graph.")
          : fromNode ? (ru ? "Не удалось раскрыть переводы. Попробуйте ещё раз." : "Transfers could not be expanded. Try again.")
          : (ru ? "Источник недоступен. Адрес остаётся на графе, попробуйте ещё раз." : "The source is unavailable. The address remains on the graph. Try again."));
      }
    } finally {
      graphRequestRunning.current = false;
      setCheckingAddress(undefined);
    }
  }

  function removeGraphAddress(address: string) {
    if (!draft || busy || graphRequestRunning.current || preview || conflict) return false;
    const remaining = draft.addresses.filter(entry => entry.address !== address);
    const keep = new Set(remaining.map(entry => entry.address));
    const id = `a:${address}`;
    const remainsInEvidence = buildCaseGraph({ ...draft, addresses: remaining,
      snapshots: draft.snapshots.filter(item => keep.has(item.address)) }).nodes.some(node => node.id === id);
    if (remainsInEvidence && !draft.nodeViews?.[id] && Object.keys(draft.nodeViews ?? {}).length >= CASE_LIMITS.nodeViews) {
      setAddressMessage(statusText(new Error("case_limit"), ru));
      return false;
    }
    attemptedAddresses.current.delete(address);
    retryOnReconnect.current.delete(address);
    updateGraphHistory({ type: "edit", apply: before => ({
      addressText: before.addressText.split(/[\s,;]+/).filter(item => item && item !== address).join("\n"),
      document: { ...before.document, addresses: remaining, nodeViews: remainsInEvidence
        ? { ...before.document.nodeViews, [id]: { ...before.document.nodeViews?.[id], hidden: true } } : before.document.nodeViews },
    }) });
    if (highlightedPath?.hops.some(hop => hop.from === address || hop.to === address)) selectPath();
    setAddressMessage("");
    return true;
  }
  const moveNode = useCallback((node: string, point: CasePosition) => {
    updateGraphHistory({ type: "edit", apply: before => before.document.nodeViews?.[node]?.pinned ? before
      : { ...before, document: { ...before.document, positions: { ...before.document.positions, [node]: point } } } });
  }, []);

  const editNode = useCallback((node: GraphNode, change: CaseNodeView) => {
    const field = "label" in change ? "label" : "note" in change ? "note" : undefined;
    updateGraphHistory({ type: "edit", group: field ? `${node.id}:${field}` : undefined, apply: before => {
      const { document } = before;
      const nodeViews = { ...document.nodeViews };
      const positions = document.positions;
      const previous = nodeViews[node.id];
      if (Object.entries(change).every(([field, value]) => previous?.[field as keyof CaseNodeView] === value)) return before;
      const view = { ...nodeViews[node.id], ...change };
      const keep = Boolean(view.label || view.note || view.hidden || view.pinned);
      if (keep && !nodeViews[node.id] && Object.keys(nodeViews).length >= CASE_LIMITS.nodeViews) return before;
      if (change.pinned && !positions[node.id] && Object.keys(positions).length >= CASE_LIMITS.positions) return before;
      if (keep) nodeViews[node.id] = view;
      else delete nodeViews[node.id];
      return { ...before, document: { ...document, nodeViews, positions: change.pinned && !positions[node.id]
        ? { ...positions, [node.id]: { x: node.x, y: node.y } } : positions } };
    } });
  }, []);

  const changeAnnotation = useCallback((id: string, change: CaseAnnotation | null) => {
    updateGraphHistory({ type: "edit", apply: before => {
      const items = before.document.annotations ?? [];
      const previous = items.find(item => item.id === id);
      if (!previous && (!change || items.length >= CASE_ANNOTATION_LIMIT)) return before;
      if (previous && change && previous.text === change.text && previous.x === change.x && previous.y === change.y) return before;
      const annotations = !change ? items.filter(item => item.id !== id)
        : previous ? items.map(item => item.id === id ? change : item) : [...items, change];
      return { ...before, document: { ...before.document, annotations } };
    } });
  }, []);

  function editConnectionColors(keys: string[], color?: string) {
    updateGraphHistory({ type: "edit", apply: before => {
      const colors = { ...before.document.connectionColors };
      if (keys.every(key => colors[key] === color)) return before;
      for (const key of keys) {
        if (color) colors[key] = color;
        else delete colors[key];
      }
      return { ...before, document: { ...before.document, connectionColors: colors } };
    } });
  }
  const rememberGraphView = useCallback((view: CaseGraphView | null) => {
    updateGraphHistory({ type: "edit", apply: before => caseGraphViewsEqual(before.document.graphView, view) ? before
      : { ...before, document: { ...before.document, graphView: view } } });
    setMessage(view ? (ru ? "Вид добавлен в черновик. Сохраните версию, чтобы открыть его позже."
      : "View added to the draft. Save the version to reopen it later.") : (ru ? "Вид убран из черновика." : "Remembered view cleared from the draft."));
    setAddressMessage("");
  }, [ru]);

  const finishGraphText = useCallback(() => updateGraphHistory({ type: "endGroup" }), []);
  const graphEditingBlocked = Boolean(preview || busy || conflict || checkingAddress);
  function arrangePeers(visible: ReportGraph, centerId: string) {
    if (!draft || graphEditingBlocked) return false;
    const result = arrangeCounterparties(visible, centerId, draft);
    if (result.status !== "arranged") {
      const messages = {
        unchanged: ru ? "Контрагенты уже расположены по кругу." : "Counterparties are already arranged.",
        limit: ru ? "В кейсе можно сохранить позиции до 300 узлов." : "A case can store positions for up to 300 nodes.",
        space: ru ? "В этой области недостаточно места для раскладки." : "There is insufficient space for this layout.",
      };
      setAddressMessage(messages[result.status]);
      return false;
    }
    updateGraphHistory({ type: "edit", apply: before => ({ ...before, document: { ...before.document,
      positions: { ...before.document.positions, ...result.positions } } }) });
    setAddressMessage(ru ? "Контрагенты разложены. Правку можно отменить." : "Counterparties arranged. You can undo this edit.");
    return true;
  }
  function stepGraph(type: "undo" | "redo") {
    const history = type === "undo" ? graphHistory.past : graphHistory.future;
    if (graphEditingBlocked || graphRequestRunning.current || !history.length) return false;
    updateGraphHistory({ type });
    setAddressMessage("");
    setMessage("");
    return true;
  }

  function graphShortcut(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.altKey || (!event.metaKey && !event.ctrlKey)
      || (event.target instanceof HTMLElement && event.target.closest("dialog[open], input, textarea, select, [contenteditable]"))) return;
    const key = event.code === "KeyZ" ? "z" : event.code === "KeyY" ? "y" : event.key.toLowerCase();
    const step = key === "z" ? (event.shiftKey ? "redo" : "undo") : key === "y" && !event.shiftKey ? "redo" : undefined;
    if (step && stepGraph(step)) event.preventDefault();
  }

  async function showVersion(version?: number) {
    if (graphRequestRunning.current) return;
    if (id && version !== undefined) {
      flushDraft(true);
      if (!pendingDraft.current) {
        router.push(withGraphReturn(casePath(lang, id) + `?version=${version}#case-tab-versions`, librarySearch), { scroll: false });
        return;
      }
    }
    setBusy(true);
    setMessage("");
    try {
      if (version === current?.version) setPreview(undefined);
      else {
        const view = await requestCases<CaseView>(`${endpoint}${version === undefined ? "" : `?version=${version}`}`, token);
        if (version === undefined) {
          forgetDraft();
          accept(view);
          setNewAddress("");
          setSnapshot("");
          setAddressMessage("");
        }
        else setPreview(view);
      }
    } catch (error) {
      setMessage(statusText(error, ru));
    } finally {
      setBusy(false);
    }
  }

  async function compareDraft() {
    if (!olderDraft || busy || graphRequestRunning.current) return;
    const checkpoint = olderDraft;
    setBusy(true);
    setMessage("");
    try {
      const input = mergeAddressText ?? checkpoint.fields.addressText;
      const tokens = [...new Set(input.split(/[\s,;]+/).filter(Boolean))];
      if (tokens.length > CASE_LIMITS.addresses) {
        setMergeAddressText(input);
        throw new Error("case_limit");
      }
      const checked = await Promise.all(tokens.map(validateAddress));
      const selected = new Map<string, CaseAddress>();
      for (const entry of checked) {
        if (!entry.ok) {
          setMergeAddressText(input);
          throw new Error("invalid_address");
        }
        selected.set(entry.address, { address: entry.address, chain: entry.chain });
      }
      const attachmentText = mergeAttachmentText ?? checkpoint.fields.snapshotInput;
      const attachment = snapshotFromInput(attachmentText);
      const [latest, base] = await Promise.all([
        requestCases<CaseView>(endpoint, token),
        current?.version === checkpoint.baseVersion ? current : requestCases<CaseView>(`${endpoint}?version=${checkpoint.baseVersion}`, token),
      ]);
      const local = restoreCaseDraft(base.document, checkpoint);
      if (attachment) {
        const { snapshot } = await requestCases<{ snapshot: CaseSnapshot }>(`/api/cases/report?${reportSourceQuery({ kind: "check", id: attachment })}`, token)
          .catch(error => { setMergeAttachmentText(attachmentText); throw error; });
        const { address, chain } = snapshot;
        selected.set(address, { address, chain });
        local.snapshots = [...local.snapshots.filter(item => item.address !== address), snapshot];
      }
      local.addresses = [...selected.values()];
      setMergeChoices({});
      setComparison({ base, local, latest });
      setMergeAddressText(undefined);
    } catch (error) {
      setMessage(statusText(error, ru));
    } finally {
      setBusy(false);
    }
  }

  const merged = useMemo(() => comparison
    ? mergeCaseDraft(comparison.base.document, comparison.local, comparison.latest.document, mergeChoices)
    : undefined, [comparison, mergeChoices]);

  useEffect(() => {
    if (comparison && !preview) window.document.getElementById("case-draft-comparison")?.focus();
  }, [comparison, preview]);

  function applyMergedDraft() {
    if (!comparison || !merged || !olderDraft || busy || merged.exceedsLimit || merged.conflicts.some(item => !mergeChoices[item.id])) return;
    const { latest } = comparison;
    const fields = { ...olderDraft.fields, snapshotInput: "", addressText: merged.document.addresses.map(entry => entry.address).join("\n") };
    pendingDraft.current = captureCaseDraft(merged.document, latest.document, latest.version, fields);
    flushDraft(true);
    accept(latest);
    updateGraphHistory({ type: "reset", document: merged.document, addressText: fields.addressText });
    setOlderDraft(undefined);
    setMergeAttachmentText(undefined);
    setNewAddress(fields.nextAddress);
    setSnapshot("");
    setRestored(false);
    setAddressMessage("");
    setMessage(merged.document === latest.document
      ? (ru ? `Открыта сохранённая версия ${latest.version}.` : `Saved version ${latest.version} is open.`)
      : (ru ? `Правки перенесены в черновик версии ${latest.version}. Нажмите «Сохранить версию».` : `Edits moved into a draft based on version ${latest.version}. Select Save version.`));
    graphSection.current?.focus();
  }

  async function save(asSeparateGraph = false) {
    if (!draft || busy || graphRequestRunning.current || conflict || (createdElsewhere && !asSeparateGraph) || (id && !current)) return;
    if (!id && !draft.addresses.length) return;
    setBusy(true);
    setAddressMessage("");
    setMessage(ru ? "Сохраняем версию на сервере…" : "Saving version to the server…");
    try {
      if (!id) {
        if (asSeparateGraph) {
          creationId.current = null;
          setCreatedElsewhere(undefined);
        }
        creationId.current ??= crypto.randomUUID();
        pendingDraft.current = captureCaseDraft(draft, undefined, 0, draftFields, creationId.current);
        flushDraft(true);
        const activeAddresses = new Set(draft.addresses.map(entry => entry.address));
        const snapshots = draft.snapshots.filter(item => activeAddresses.has(item.address));
        const reportSource = source && snapshots.some(item => item.id === source.id) ? source : undefined;
        const created = await requestCases<{ id: string; version: number }>(endpoint, token, {
          method: "POST", body: JSON.stringify({
            id: creationId.current, title: draft.title, notes: draft.notes, addresses: [...activeAddresses],
            graph: { positions: draft.positions, routes: draft.pendingRoutes?.length ? draft.pendingRoutes : undefined, connectionColors: draft.connectionColors, nodeViews: draft.nodeViews, annotations: draft.annotations, graphView: draft.graphView, riskProfile: draft.riskProfile,
              snapshotIds: snapshots.filter(item => item.id !== reportSource?.id).map(item => item.id), reportSource, importFrom: draft.importedFrom },
          }),
        });
        forgetDraft();
        router.replace(withGraphReturn(reportSource ? savedGraphPath(lang, created.id, created.version) : casePath(lang, created.id) + (importGraph || copyFrom ? "#case-graph" : ""), librarySearch));
        return;
      }
      const checkpoint = captureCaseDraft(draft, current!.document, current!.version, draftFields);
      const previous = pendingDraft.current ?? latestStored.current;
      const attempt = previous?.attemptId && sameCaseCheckpoint(previous, checkpoint) ? previous.attemptId : crypto.randomUUID();
      const sent = submittedEdit.current ?? submittedCaseEdit(checkpoint, attempt);
      submittedEdit.current = sent;
      checkpoint.submitted = sent;
      pendingDraft.current = checkpoint;
      flushDraft(true);
      const latest = await requestCases<CaseView & { confirmedVersion?: number }>(endpoint, token, {
        method: "PUT", body: JSON.stringify(caseEditRequest(sent)),
      });
      const target = latest.confirmedVersion ?? latest.version;
      const accepted = latest.version === target ? latest : await requestCases<CaseView>(`${endpoint}?version=${target}`, token);
      confirmEdit(checkpoint, accepted, latest);
    } catch (error) {
      const code = error instanceof Error ? error.message : undefined;
      const uncertain = error instanceof TypeError || error instanceof SyntaxError || code === "unavailable";
      if (id && submittedEdit.current) {
        if (uncertain) setNeedsRetry(true);
        else {
          submittedEdit.current = undefined;
          setNeedsRetry(false);
          pendingDraft.current = captureCaseDraft(draft, current!.document, current!.version, draftFields);
          flushDraft(true);
        }
      }
      if (code === "already_created" && creationId.current) setCreatedElsewhere(creationId.current);
      else if (code === "conflict" && current) {
        const checkpoint = captureCaseDraft(draft, current.document, current.version, draftFields);
        pendingDraft.current = checkpoint;
        flushDraft(true);
        setOlderDraft(checkpoint);
        setConflict(true);
      }
      if (code === "path_missing" && draftRouteList.current) {
        draftRouteList.current.open = true;
        draftRouteList.current.scrollIntoView({ block: "center" });
        setMessage(ru ? "В выбранных снимках отсутствует один из переводов. Уберите устаревший путь и сохраните граф снова."
          : "A selected transfer is missing from the snapshots. Remove the outdated path and save again.");
        return;
      }
      setMessage(code === "already_created" ? (ru ? "Первая версия уже сохранена. Последующие изменения остались в черновике."
        : "The first version already exists. Later changes are still in the draft.")
        : error instanceof TypeError || error instanceof SyntaxError || code === "unavailable"
          ? (ru ? "Подтверждение сохранения не получено. Повторите сохранение версии, когда появится связь."
            : "Save confirmation was not received. Retry saving the version when connected.")
          : statusText(error, ru));
    } finally {
      setBusy(false);
    }
  }

  const backLink = (
    <a className="text-sm text-brand underline" href={librarySearch ? href(graphListPath(librarySearch, source && reportSourceQuery(source)), lang) : id ? casePath(lang) : href("/graphs", lang)}>{librarySearch ? (ru ? "Вернуться к графам" : "Back to graphs") : id ? (ru ? "Все кейсы" : "All cases") : (ru ? "Сохранённые графы" : "Saved graphs")}</a>
  );
  if ((id && !current) || !document || !graph || !draft) {
    const loadingText = id ? (ru ? "Загружаем кейс…" : "Loading the case…")
      : (ru ? "Загружаем снимок…" : "Loading the snapshot…");
    return <div className="space-y-3">
      <p role="status">{message || loadingText}</p>
      {loadFailed && backLink}
      {loadFailed && <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => { setMessage(""); setLoadFailed(false); setLoadRevision(value => value + 1); }}>
          {ru ? "Загрузить заново" : "Retry loading"}
        </button>
        {downloadableAfterFailure && <button type="button" className={button} onClick={exportDraft}>{ru ? "Скачать черновик" : "Download draft"}</button>}
      </div>}
    </div>;
  }
  const displayed = preview?.version ?? current?.version ?? 0;
  const pngSaved = Boolean(preview || (displayed && !dirty));
  const pngDetails = pngSaved ? (ru ? `Сохранённая версия ${displayed}` : `Saved version ${displayed}`)
    : displayed ? (ru ? `Черновик на основе версии ${displayed}` : `Draft based on version ${displayed}`) : (ru ? "Черновик" : "Draft");
  const latestVersion = comparison?.latest.version ?? current?.version;
  const versionLabel = conflict && !comparison ? (ru ? "Открыта версия" : "Open version") : (ru ? "На сервере: версия" : "Server: version");
  const serverVersion = latestVersion ? `${versionLabel} ${latestVersion}` : "";
  const historyMessage = graphHistory.lastStep === "undo" ? (ru ? "Правка графа отменена." : "Graph edit undone.")
    : graphHistory.lastStep === "redo" ? (ru ? "Правка графа повторена." : "Graph edit redone.") : "";
  const draftSavedTime = draftStatus ? new Date(draftStatus.at).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
  const localDraftStatus = draftStatus?.status === "browser"
    ? (ru ? `Черновик в браузере · ${draftSavedTime}` : `Browser draft · ${draftSavedTime}`)
    : draftStatus?.status === "tab" ? (ru ? `Черновик в этой вкладке · ${draftSavedTime}` : `Draft in this tab · ${draftSavedTime}`)
      : draftStatus?.status === "unavailable" ? (ru ? "Хранилище браузера недоступно. Скачайте черновик или сохраните версию." : "Browser storage is unavailable. Download the draft or save a version.")
        : (ru ? "Сохраняем черновик…" : "Saving draft…");

  function discardDraft() {
    if (graphRequestRunning.current) return;
    if (id) { void showVersion(); return; }
    forgetDraft();
    updateGraphHistory({ type: "reset", document: sourceQuery || copyFrom ? undefined : emptyDraft });
    setNewAddress("");
    setSnapshot("");
    setNaming(false);
    setCreatedElsewhere(undefined);
    setAddressMessage("");
    creationId.current = null;
    if (sourceQuery || copyFrom) setLoaded(false);
  }

  async function transition(action: LifecycleAction) {
    if (!current || requestedPreview || busy || checkingAddress || (!locked && (meaningfulDraft || conflict))) return;
    setBusy(true);
    setLifecycleError("");
    try {
      const next = await requestCases<CaseView>(endpoint + "/lifecycle", token, {
        method: "POST", body: JSON.stringify({ baseVersion: current.version, action }),
      });
      accept(next);
      if (olderDraft) setConflict(true);
    } catch (error) {
      setLifecycleError(statusText(error, ru));
    } finally { setBusy(false); }
  }

  function toggleDraftRoute(selection: GraphRouteSelection) {
    if (graphEditingBlocked) return;
    const key = graphRouteKey(selection);
    updateGraphHistory({ type: "edit", apply: before => {
      const routes = before.document.pendingRoutes ?? [];
      const filtered = routes.filter(route => graphRouteKey(route) !== key);
      if (filtered.length === routes.length) {
        if (routes.length + (before.document.paths?.length ?? 0) >= CASE_LIMITS.paths) return before;
        filtered.push(selection);
      }
      return { ...before, document: { ...before.document, pendingRoutes: filtered.length ? filtered : undefined } };
    } });
  }

  async function persistPath(input: { from: string; to: string; key: string; criteria?: CasePathInput } | { graphRoute: GraphRouteSelection }) {
    if (busy || dirty || preview || conflict || !current) return;
    setBusy(true);
    setMessage("");
    try {
      const view = await requestCases<CaseView>(`${endpoint}/paths`, token, {
        method: "POST", body: JSON.stringify({ baseVersion: current.version, ...input }),
      });
      accept(view);
      setMessage(ru ? "Путь и транзакции сохранены в кейсе." : "Path and transactions saved to the case.");
    } catch (error) {
      setConflict(error instanceof Error && error.message === "conflict");
      setMessage(statusText(error, ru));
    } finally {
      setBusy(false);
    }
  }

  async function saveTransferDecision(input: TransferDecisionInput) {
    if (!current || graphEditingBlocked || meaningfulDraft) throw new Error(ru ? "Сначала сохраните правки графа." : "Save your graph edits first.");
    setBusy(true);
    try {
      const view = await requestCases<CaseView>(`${endpoint}/transfer-review`, token, {
        method: "POST", body: JSON.stringify({ ...input, baseVersion: current.version }),
      });
      accept(view);
    } catch (error) {
      if (error instanceof Error && error.message === "conflict") setConflict(true);
      throw new Error(statusText(error, ru));
    } finally { setBusy(false); }
  }

  async function saveConclusion(input: CaseConclusionInput): Promise<CaseView> {
    setBusy(true);
    try {
      const saved = await requestCases<CaseView>(`${endpoint}/conclusion`, token, { method: "PUT", body: JSON.stringify(input) });
      if (saved.item.current_version > saved.version) {
        accept(await requestCases<CaseView>(endpoint, token));
        setPreview(saved);
      } else accept(saved);
      return saved;
    } finally {
      setBusy(false);
    }
  }

  async function downloadDossier(format: DossierFormat) {
    if (!id || exporting || (format === "xlsx" && !preview && dirty)) return;
    setExporting(format);
    setMessage("");
    try {
      const params = new URLSearchParams({ version: String(displayed), format, lang });
      const response = await fetch(`${endpoint}/dossier?${params}`, {
        method: format === "zip" ? "POST" : "GET", cache: "no-store", headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error((await response.json()).error ?? "unavailable");
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = window.document.createElement("a");
      link.href = objectUrl;
      link.download = dossierFilename(id, displayed, format);
      link.click();
      if (format === "zip") {
        const manifest = response.headers.get("X-Manifest-SHA256");
        const archive = response.headers.get("X-Archive-SHA256");
        if (manifest && archive) setReceipt({ scope: `${id}/${displayed}/${lang}`, manifest, archive });
      }
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      setMessage(statusText(error, ru));
    } finally {
      setExporting(undefined);
    }
  }

  return (
    <div className="space-y-3 sm:[&_[id]]:scroll-mt-32">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="break-words text-2xl font-semibold">{document.title || (importGraph
          ? (ru ? "Импорт графа" : "Import graph") : (ru ? "Новый граф" : "New graph"))}</h2>
        {current && <label className="flex items-center gap-2 text-sm text-ink-soft sm:ml-auto">
          {ru ? "Раздел кейса" : "Case section"}
          <select id={`case-tab-${section}`} className="min-h-10 rounded-lg border border-rule bg-paper px-2 text-ink" value={section}
            onChange={event => { window.location.hash = "case-tab-" + event.target.value; }}>
            {(Object.keys(caseSections) as CaseSection[]).map(key =>
              <option key={key} value={key}>{caseSections[key][ru ? 0 : 1]}</option>)}
          </select>
        </label>}
        <span className="text-xs text-ink-soft">{displayed ? `${ru ? "Версия" : "Version"} ${displayed}` : (ru ? "Черновик" : "Draft")}</span>
        <span className="ml-auto">{backLink}</span>
      </div>
      {document.importedFrom && <a className="inline-block text-sm text-brand underline"
        href={withGraphReturn(savedGraphPath(lang, document.importedFrom.caseId, document.importedFrom.version), librarySearch)}>
        {ru ? `Исходный граф · версия ${document.importedFrom.version}` : `Source graph · version ${document.importedFrom.version}`}
      </a>}
      {importGraph && !meaningfulDraft && <div className="glass rounded-xl p-4">
        <label className="block text-sm font-medium">{ru ? "JSON-файл Wallet Checker" : "Wallet Checker JSON file"}
          <input className={field} type="file" accept=".json,application/json" disabled={busy || Boolean(checkingAddress)}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void previewGraphFile(file);
            }} />
        </label>
        <p className="mt-2 text-sm text-ink-soft">{ru ? "Выберите сохранённое досье или скачанный черновик, до 8 МБ." : "Choose a saved dossier or downloaded draft, up to 8 MB."}</p>
        {importPreview && <section aria-label={ru ? "Предпросмотр импорта" : "Import preview"} className="mt-3 space-y-2 border-t border-rule pt-3">
          <h3 className="break-all font-medium">{importPreview.name}</h3>
          <p className="text-sm">{importPreview.source
            ? (ru ? `JSON-досье · версия ${importPreview.source.version}` : `JSON dossier · version ${importPreview.source.version}`)
            : (ru ? "JSON-черновик" : "JSON draft")}</p>
          <p className="text-sm text-ink-soft">{ru ? "Адреса" : "Addresses"} · {importPreview.document.addresses.length}
            {" · "}{ru ? "Снимки" : "Snapshots"} · {importPreview.document.snapshots.length}
            {" · "}{ru ? "Аннотации" : "Annotations"} · {importPreview.document.annotations?.length ?? 0}</p>
          {Boolean(importPreview.document.transferDecisions?.length || importPreview.document.receiptReviews?.length) &&
            <p className="text-sm text-ink-soft">{ru ? "Решения по событиям" : "Event decisions"} · {importPreview.document.transferDecisions?.length ?? 0}
              {" · "}{ru ? "Сверки переводов" : "Transfer reviews"} · {importPreview.document.receiptReviews?.length ?? 0}</p>}
          {importPreview.source && <p className="text-sm">{importPreview.document.importedFrom
            ? (ru ? "Снимки взяты из доступной вам версии кейса." : "Snapshots come from the case version you can access.")
            : (ru ? "Исходная версия недоступна. Будет импортирована раскладка из файла." : "The source version is unavailable. The layout will be imported from the file.")}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={busy || Boolean(checkingAddress)} onClick={() => {
              updateGraphHistory({ type: "reset", document: importPreview.document });
              setImportPreview(undefined);
            }}>{ru ? "Импортировать в граф" : "Import into graph"}</button>
            <button type="button" className={button} onClick={() => setImportPreview(undefined)}>{ru ? "Отмена" : "Cancel"}</button>
          </div>
        </section>}
      </div>}
      {importGraph && document.addresses.length > 0 && <p className="text-sm text-ink-soft" role="status">{document.importedFrom
        ? (ru ? `Скопирована сохранённая версия ${document.importedFrom.version}. Изменения можно сохранить в отдельный кейс.`
          : `Saved version ${document.importedFrom.version} was copied. Save changes as a separate case.`)
        : (ru ? "Из файла загружены адреса и раскладка. Чтобы добавить переводы, постройте связи по адресу."
          : "Addresses and layout were loaded from the file. Build from an address to add transfers.")}</p>}
      {message && section !== "graph" && <p role="status" className="text-sm text-ink-soft">{message}</p>}
      {id && current && <TravelCaseBacklinks token={token} id={id} version={displayed} lang={lang} />}
      {document.travelRuleDemo && <p className="text-sm text-warn">
        {ru ? "Синтетические данные." : "Synthetic data."}{" "}
        <a className="text-brand underline" href={href(`/travel-rule?transfer=${document.travelRuleDemo.transferId}`, lang)}>
          {ru ? "К демопереводу" : "Back to demo transfer"}
        </a>
      </p>}
      {document.monitorAlert && <p className="text-sm text-ink-soft">
        <a className="text-brand underline" href={href(`/monitoring/alerts?alert=${document.monitorAlert.id}`, lang)}>{ru ? "Алерт мониторинга" : "Monitoring alert"}</a>
        {" · "}{fmtDateTime(document.monitorAlert.at, lang)} UTC
      </p>}
      {!preview && comparison && merged && <CaseDraftComparison ru={ru} base={comparison.base.version} version={comparison.latest.version}
        conflicts={merged.conflicts} choices={mergeChoices} exceedsLimit={merged.exceedsLimit}
        onChoose={(id, value) => setMergeChoices(current => ({ ...current, [id]: value }))}
        onApply={applyMergedDraft} onCancel={() => { setComparison(undefined); graphSection.current?.focus(); }} />}
      <div inert={section !== "graph"} className={section === "graph" ? undefined : "invisible h-0 overflow-hidden"}>
        <section ref={graphSection} id="case-graph" tabIndex={-1} onKeyDown={graphShortcut}
          className="min-w-0 scroll-mt-20 space-y-3 outline-none" aria-labelledby="case-graph-title">
          <h3 id="case-graph-title" className="sr-only">{ru ? "Граф кейса" : "Case graph"}</h3>
          {!preview && draft?.pendingRoutes && draft.pendingRoutes.length > 0 && <details ref={draftRouteList} className="rounded-lg border border-rule p-2 text-sm">
            <summary className="cursor-pointer">{id ? (ru ? "Пути к сохранению" : "Paths to save") : (ru ? "Пути в первой версии" : "Paths in first version")} · {draft.pendingRoutes.length}</summary>
            <ul className="mt-2 space-y-2">{draft.pendingRoutes.map(route => <li key={graphRouteKey(route)} className="break-all">
              <span>{[route.hops[0].from, ...route.hops.map(h => h.to)].join(" → ")} · {route.asset}</span>
              <span className="block font-mono text-xs text-ink-soft">{route.hops.map(h => h.txId).join(" → ")}</span>
              <button type="button" disabled={graphEditingBlocked} className="text-brand underline" onClick={() => toggleDraftRoute(route)}>
                {ru ? "Убрать" : "Remove"}</button>
            </li>)}</ul>
          </details>}
          {needsBalances && balanceSource?.scope === balanceScope && balanceSource?.partial && <p role="status" className="text-sm text-ink-soft">
            {ru ? "Не удалось загрузить все балансы из исходных снимков." : "Some original balances could not be loaded."}{" "}
            <button type="button" className="text-brand underline" onClick={() => setBalanceAttempt(n => n + 1)}>
              {ru ? "Повторить" : "Retry"}</button>
          </p>}
          <RelationGraph key={preview?.version ?? "editing"} graph={graph} lang={lang} workspace monitorAccess={{ token }}
            pngSource={{
              title: document.title || (ru ? "Граф расследования" : "Investigation graph"),
              details: id ? `${pngDetails} · ${id}` : pngDetails,
              filename: `wallet-graph${id ? `-${id}` : ""}-${pngSaved ? `v${displayed}` : "draft"}.png`,
            }}
            snapshotSearch={snapshotSearch && { ...snapshotSearch, reset: localFocus ? () => setSearchPreview(undefined) : undefined }}
            renderSnapshotPeers={root => {
              const peers = savedBitcoinPeers(document, root);
              if (!peers.length) return null;
              return <label className="mb-3 block text-sm">{ru ? "Другие BTC-контрагенты в снимке" : "Other BTC counterparties in snapshot"} · {peers.length}
                <select className={field + " mt-1 block w-full min-w-0"} value={selectedPeer?.root === root ? selectedPeer.peer : ""}
                  onChange={event => setPeerPreview(event.target.value ? { scope: peerScope, choice: { root, peer: event.target.value } } : undefined)}>
                  <option value="">{ru ? "Начальный граф" : "Initial graph"}</option>
                  {peers.map(peer => <option key={peer} value={peer}>{peer}</option>)}
                </select>
              </label>;
            }}
            renderTransferDecision={event => <TransferDecisionForm txId={event.txId} eventIndex={event.eventIndex} lang={lang}
              decision={document.transferDecisions?.find(row => row.txId === event.txId && row.eventIndex === event.eventIndex)}
              onSave={id && !preview && !document.travelRuleDemo ? saveTransferDecision : undefined}
              disabled={graphEditingBlocked || meaningfulDraft} />}
            initialFocus={versionFocus}
            annotations={document.annotations}
            onChangeAnnotation={graphEditingBlocked ? undefined : changeAnnotation}
            graphView={document.graphView} manualPositions={document.positions}
            onRememberView={graphEditingBlocked ? undefined : rememberGraphView}
            onRestorePath={selectPath}
            pathAction={selection => {
              const saved = document.paths?.find(path => matchesGraphRoute(path, selection));
              if (saved) return id ? <a className="text-brand underline" href={`#saved-path-${saved.id}`}>
                {ru ? "Открыть сохранённый путь" : "Open saved path"}</a> : <span>{ru ? "Путь включён в копию" : "Path included in copy"}</span>;
              if (preview) return null;
              if (!id || dirty) {
                const routes = draft?.pendingRoutes ?? [];
                const included = routes.some(route => graphRouteKey(route) === graphRouteKey(selection));
                const full = !included && routes.length + (document.paths?.length ?? 0) >= CASE_LIMITS.paths;
                return <button type="button" aria-pressed={included} disabled={graphEditingBlocked || full}
                  className={button} onClick={() => toggleDraftRoute(selection)}>
                  {included ? (ru ? "Убрать путь из черновика" : "Remove path from draft")
                    : full ? (ru ? "Достигнут лимит путей" : "Path limit reached")
                    : id ? (ru ? "Сохранить вместе с правками" : "Include with graph edits")
                    : (ru ? "Включить путь в первую версию" : "Include path in first version")}</button>;
              }
              return <button type="button" className={button} disabled={graphEditingBlocked}
                onClick={() => void persistPath({ graphRoute: selection })}>
                {ru ? "Сохранить путь в кейсе" : "Save path to case"}</button>;
            }}
            onArrangePeers={graphEditingBlocked ? undefined : arrangePeers}
            onMove={graphEditingBlocked ? undefined : moveNode}
            branch={!preview && !busy && !conflict ? {
              action: address => caseBranchAction(document, address), pending: checkingAddress,
              expand: address => void buildAtAddress(address, "expand"),
              refresh: address => void buildAtAddress(address, "refresh"),
            } : undefined}
            onPasteAddress={graphEditingBlocked ? undefined : address => buildAtAddress(address, "paste")}
            unloadedAddresses={document.addresses.filter(wallet => !document.snapshots.some(check => check.address === wallet.address)
              && !document.deepChecks?.some(check => check.address === wallet.address && check.facts?.historyStatus === "checked")).map(wallet => wallet.address)}
            onRemoveAddress={graphEditingBlocked ? undefined : removeGraphAddress}
            connectionColors={document.connectionColors}
            onColorConnections={graphEditingBlocked ? undefined : editConnectionColors}
            nodeViews={document.nodeViews ?? {}}
            onEditNode={graphEditingBlocked ? undefined : editNode}
            onNodeTextBlur={finishGraphText}
            highlightedPath={highlightedPath}
            onClearPath={() => selectPath()}
            emptyHint={graph.nodes.length || preview ? undefined : (ru ? "Вставьте один или несколько адресов TRON или BTC. Связи по переводам появятся автоматически." : "Paste one or more TRON or BTC addresses. Matching transfers appear automatically.")}
            editControls={!preview && <div className="flex flex-wrap gap-2" role="group" aria-label={ru ? "Правки графа" : "Graph edits"}>
              <button type="button" className={button} disabled={graphEditingBlocked || !graphHistory.past.length}
                aria-keyshortcuts="Control+Z Meta+Z" onClick={() => stepGraph("undo")}>
                <span aria-hidden="true" className="mr-1.5">↶</span>{ru ? "Отменить" : "Undo"}
              </button>
              <button type="button" className={button} disabled={graphEditingBlocked || !graphHistory.future.length}
                aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" onClick={() => stepGraph("redo")}>
                <span aria-hidden="true" className="mr-1.5">↷</span>{ru ? "Повторить" : "Redo"}
              </button>
              {(meaningfulDraft || olderDraft) && <>
                <button type="button" className={button} disabled={busy} onClick={exportDraft}>{ru ? "Скачать черновик" : "Download draft"}</button>
                <button type="button" className={button} disabled={busy || Boolean(checkingAddress)} onClick={discardDraft}>
                  {ru ? "Отбросить черновик" : "Discard draft"}
                </button>
              </>}
            </div>}
            toolbar={(showConnection, toolsOpen) => <div className="space-y-2">
              {preview && <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-ink-soft">{ru ? `Сохранённая версия ${preview.version}` : `Saved version ${preview.version}`}</span>
                {requestedPreview && <button type="button" className={button} disabled={busy} onClick={() => {
                  setPreview(undefined);
                  if (initialVersion && id) router.replace(withGraphReturn(casePath(lang, id) + "#case-graph", librarySearch), { scroll: false });
                }}>{locked ? (ru ? "К текущему состоянию кейса" : "Back to current case") : (ru ? "Редактировать кейс" : "Edit case")}</button>}
              </div>}
              {!preview && (meaningfulDraft || olderDraft || conflict && serverVersion) && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                {serverVersion && <span className="text-ink-soft">{serverVersion}</span>}
                {!olderDraft && meaningfulDraft && <span className={draftStatus?.status === "unavailable" ? "text-warn" : "text-ink-soft"} role="status">
                  {restored && (ru ? "Черновик восстановлен. " : "Draft restored. ")}{localDraftStatus}
                </span>}
                {olderDraft && <p role="alert" className="text-warn">{ru
                  ? `Черновик сделан на основе версии ${olderDraft.baseVersion}. Последняя версия кейса уже обновилась.`
                  : `The draft is based on version ${olderDraft.baseVersion}. The case has since been updated.`}</p>}
                {olderDraft && <button type="button" className={primary} disabled={busy || Boolean(comparison)} onClick={() => void compareDraft()}>
                  {ru ? "Сравнить версии" : "Compare versions"}
                </button>}
              </div>}
              {!preview && conflict && !olderDraft && <button type="button" className={button} disabled={busy} onClick={() => void showVersion()}>
                {ru ? "Загрузить последнюю версию" : "Load the latest version"}
              </button>}
              {!preview && olderDraft && mergeAddressText !== undefined && <label className="block text-sm">
                {ru ? "Исправьте адреса в черновике перед сравнением" : "Fix the draft addresses before comparing"}
                <textarea className={`${field} font-mono`} rows={3} maxLength={100_000} disabled={busy} value={mergeAddressText}
                  onChange={event => setMergeAddressText(event.target.value)} />
              </label>}
              {!preview && olderDraft && mergeAttachmentText !== undefined && <label className="block text-sm">
                {ru ? "Исправьте ссылку на проверку или очистите поле" : "Fix the check link or clear the field"}
                <input className={field} maxLength={350} disabled={busy} value={mergeAttachmentText}
                  onChange={event => setMergeAttachmentText(event.target.value)} />
              </label>}
              {createdElsewhere && <div className="flex flex-wrap gap-2 text-sm">
                <a className={button} href={withGraphReturn(casePath(lang, createdElsewhere), librarySearch)}>{ru ? "Открыть сохранённый кейс" : "Open saved case"}</a>
                <button className={button} type="button" disabled={busy || Boolean(checkingAddress) || !draft.title.trim() || !document.addresses.length}
                  onClick={() => void save(true)}>{ru ? "Сохранить правки как отдельный граф" : "Save edits as a separate graph"}</button>
              </div>}
              {directLinks && document.addresses.length > 1 && <details className="rounded-lg border border-rule px-3 py-2 text-sm">
                <summary className="cursor-pointer">{ru ? "Связи между адресами кейса" : "Connections between case addresses"} · {directLinks.connections.length}</summary>
                {directLinks.connections.length > 0 && <ul className="mt-2 max-h-48 space-y-1 overflow-auto">
                  {directLinks.connections.map(edge => <li key={edge.id}><button type="button" onClick={() => showConnection(edge)}
                    className="min-h-9 break-words text-left text-brand underline">
                    <span className="font-mono" title={edge.source.slice(2)}>{shortAddr(edge.source.slice(2))}</span> → {" "}
                    <span className="font-mono" title={edge.target.slice(2)}>{shortAddr(edge.target.slice(2))}</span>
                    {" · "}{edgeAmount(edge, ru ? "ru-RU" : "en-US")} {edge.asset} · {ru ? "Хешей" : "Hashes"}: {edge.transactions?.length ?? 0}
                  </button></li>)}
                </ul>}
                {!directLinks.connections.length && <p className="mt-2 text-ink-soft">{!directLinks.paired
                  ? (ru ? "Для поиска нужны два адреса одной сети." : "Place two addresses on the same network to look for transfers.")
                  : (ru ? "В данных кейса пока нет прямых переводов между этими адресами." : "The case data has no direct transfers between these addresses yet.")}</p>}
                {!preview && directLinks.missing.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button type="button" className={button} disabled={graphEditingBlocked || !directLinks.capacity || Boolean(checkRetryAt)} onClick={() => void connectPlacedAddresses()}>
                    {ru ? "Найти переводы между адресами" : "Find transfers between addresses"}</button>
                  <span className="text-xs text-ink-soft">{ru ? "Адресов без проверки" : "Addresses without a check"} · {directLinks.missing.length}
                    {directLinks.missing.length > directLinks.capacity && " · " + (ru ? "Свободно мест для снимков" : "Snapshot slots available") + " · " + directLinks.capacity}</span>
                </div>}

              </details>}
              {!preview && <div className="flex min-w-0 items-end gap-2">
                <form className="flex min-w-0 flex-1 items-end gap-2"
                  onSubmit={event => { event.preventDefault(); void buildAtAddress(newAddress, "add"); }}>
                  <label className="min-w-0 flex-1 text-sm">{ru ? "Адрес TRON или BTC" : "TRON or BTC address"}
                    <input value={newAddress} maxLength={GRAPH_ADDRESS_INPUT_LIMIT} disabled={graphEditingBlocked} className={`${field} font-mono`} placeholder={ru ? "Вставьте адрес" : "Paste an address"}
                      onPaste={event => {
                        const pasted = event.clipboardData.getData("text/plain");
                        const field = event.currentTarget;
                        const start = field.selectionStart ?? field.value.length;
                        const end = field.selectionEnd ?? start;
                        const value = field.value.slice(0, start) + pasted.replace(/[\r\n]+/g, " ") + field.value.slice(end);
                        if (value.length > GRAPH_ADDRESS_INPUT_LIMIT) {
                          event.preventDefault();
                          setAddressMessage(ru ? "Список слишком длинный. В графе помещается до 40 адресов." : "This list is too long. A graph holds up to 40 addresses.");
                        } else if (/[\r\n]/.test(pasted)) {
                          event.preventDefault();
                          setNewAddress(value);
                        }
                      }}
                      onChange={event => setNewAddress(event.target.value)} />
                  </label>
                  <button type="submit" aria-label={ru ? "Добавить адрес" : "Add address"} title={ru ? "Добавить адрес" : "Add address"} className={`${primary} min-h-11 shrink-0 justify-center max-sm:size-11 max-sm:p-0`} disabled={graphEditingBlocked || !newAddress.trim()}>
                    <Plus size={20} aria-hidden="true" className="sm:hidden" /><span className="hidden sm:inline">{ru ? "Добавить адрес" : "Add address"}</span>
                  </button>
                </form>
                {(id || (!naming && document.addresses.length > 0)) && <button type="button" className={`${button} min-h-11 shrink-0 justify-center max-sm:px-2 max-[380px]:size-11`} aria-label={id ? (needsRetry ? (ru ? "Повторить сохранение" : "Retry save") : (ru ? "Сохранить версию" : "Save version")) : (ru ? "Сохранить граф" : "Save graph")}
                  disabled={busy || Boolean(checkingAddress) || conflict || Boolean(createdElsewhere) || (id ? !needsRetry && (!dirty || !draft.title.trim()) : !document.addresses.length)}
                  onClick={() => { if (id) void save(); else setNaming(true); }}>
                  <span aria-hidden="true" className="hidden max-[380px]:inline-flex">{needsRetry ? <RotateCw size={18} /> : <Save size={18} />}</span>
                  <span className="max-[380px]:hidden sm:hidden">{needsRetry ? (ru ? "Повторить" : "Retry") : (ru ? "Сохранить" : "Save")}</span>
                  <span className="hidden sm:inline">{id ? (needsRetry ? (ru ? "Повторить сохранение" : "Retry save") : (ru ? "Сохранить версию" : "Save version")) : (ru ? "Сохранить граф" : "Save graph")}</span>
                </button>}
              </div>}
              {!preview && toolsOpen && <GraphEntityPicker token={token} lang={lang} chain={document.addresses.at(-1)?.chain}
                pick={{ disabled: graphEditingBlocked, placed: new Set(document.addresses.map(entry => entry.address)),
                  select: address => { void buildAtAddress(address, "add"); } }} />}
              {!id && naming && <form className="flex flex-wrap items-end gap-2 border-t border-rule pt-2"
                onSubmit={event => { event.preventDefault(); void save(); }}>
                <label className="min-w-0 flex-1 basis-64 text-sm">{ru ? "Название графа" : "Graph name"}
                  <input autoFocus className={field} value={draft.title} maxLength={CASE_LIMITS.title} required disabled={busy}
                    onChange={event => updateGraphHistory({ type: "caseText", field: "title", text: event.target.value })} />
                </label>
                <button className={primary} disabled={busy || Boolean(checkingAddress) || Boolean(createdElsewhere) || !draft.title.trim() || !document.addresses.length}>{ru ? "Сохранить версию 1" : "Save version 1"}</button>
              </form>}
              {toolsOpen && document.addresses.length > 0 && <ul className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto" aria-label={ru ? "Адреса кейса" : "Case addresses"}>
                {document.addresses.map(entry => <li key={entry.address} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rule pl-2 text-xs" title={entry.address}>
                  <span className="font-mono">{entry.chain === "bitcoin" ? "BTC" : "TRON"} · {shortAddr(entry.address)}</span>
                  {!preview && <button type="button" className="grid size-11 place-items-center rounded-lg text-lg text-ink-soft hover:bg-surface-2 hover:text-danger disabled:opacity-40"
                    disabled={busy || Boolean(checkingAddress) || conflict} onClick={() => removeGraphAddress(entry.address)}
                    aria-label={`${ru ? "Убрать адрес" : "Remove address"} ${entry.address}`}>×</button>}
                </li>)}
              </ul>}
              {checkRetryAt && !preview && <p role="status" className="text-sm text-ink-soft">
                {ru ? "Лимит запросов. Следующая проверка возможна после " : "Request limit reached. Next check available after "}
                <time dateTime={new Date(checkRetryAt).toISOString()}>{fmtDateTime(new Date(checkRetryAt).toISOString(), lang, true)} UTC</time>.
              </p>}
              {(findingLinks || checkRetryAt && !preview && !retryStopped && document.addresses.some(wallet => caseBranchAction(document, wallet.address) === "load")) &&
                <button type="button" className={button + " mt-2"} onClick={() => findingLinks ? groupRequest.current?.abort() : stopWaitingSearch()}>
                  {ru ? "Остановить поиск" : "Stop search"}</button>}
              {(addressMessage || checkingAddress || message || (!preview && historyMessage)) && <p className="text-sm text-ink-soft" role="status">
                {checkingAddress ? addressMessage || (ru ? `Загружаем переводы для ${shortAddr(checkingAddress)}…` : `Loading transfers for ${shortAddr(checkingAddress)}…`) : addressMessage || message || historyMessage}
              </p>}
            </div>} />
        </section>
      </div>
      {current && <>
      <div hidden={section !== "evidence"} className="space-y-5">
        <CaseEvidence key={`evidence:${displayed}`} view={preview ?? current} lang={lang}
          threadId={initialVersion === displayed ? threadId : undefined} initialSearch={preview?.version === initialVersion && focus?.kind !== "node" ? focus?.value : undefined} />
        <CaseDeepChecks
          receiptEndpoint={preview || document.travelRuleDemo ? undefined : endpoint + "/receipts"}
          lang={lang} document={document} historyEndpoint={`${endpoint}/deep-check/jobs`} endpoint={preview || document.travelRuleDemo ? undefined : `${endpoint}/deep-check/jobs`}
          caseHref={casePath(lang, id)} version={preview?.version ?? current.version}
          token={token} disabled={graphEditingBlocked} dirty={dirty}
          setBusy={running => { setBusy(running); if (running) setMessage(""); }}
          refresh={async () => accept(await requestCases<CaseView>(endpoint, token))} errorText={statusText}
        />
        <CasePaths document={document} lang={lang} disabled={busy || conflict || Boolean(checkingAddress)} dirty={dirty}
          save={preview ? undefined : (from, to, key, criteria) => persistPath({ from, to, key, criteria })} showInitialPath={showInitialPath}
          onHighlight={path => {
            selectPath(path.id);
            window.location.hash = "case-graph";
          }} />
        {!document.travelRuleDemo && <CaseRiskPreview loadPersonal={() => ownProfile(account, token)} key={preview ? displayed : "edit"} document={document} lang={lang} readOnly={Boolean(preview || current.item.closed || current.item.archived)}
          disabled={graphEditingBlocked} dirty={dirty} saveVersion={() => void save()}
          onApply={riskProfile => updateGraphHistory({ type: "edit", apply: before => ({
            ...before, document: { ...before.document, riskProfile },
          }) })} />}
      </div>
      <div hidden={section !== "notes"} className="space-y-5">
        {preview ? (
          <section className="glass rounded-xl p-5">
            <h3 id="case-saved-notes" className="scroll-mt-24 font-semibold">{ru ? "Сохранённые заметки" : "Saved notes"}</h3>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm">{document.notes || "—"}</p>
            <h3 className="mt-4 font-semibold">{ru ? "Адреса" : "Addresses"}</h3>
            <ul className="mt-2 space-y-1 break-all font-mono text-sm">{document.addresses.map(entry => <li key={entry.address}>{entry.address}</li>)}</ul>
          </section>
        ) : (
          <form id="case-saved-notes" className="glass scroll-mt-24 space-y-4 rounded-xl p-5" onSubmit={event => { event.preventDefault(); void save(); }}>
            <fieldset disabled={graphEditingBlocked} className="space-y-4">
              <label className="block text-sm">{ru ? "Название" : "Title"}
                <input className={field} value={draft.title} maxLength={CASE_LIMITS.title}
                  onChange={event => updateGraphHistory({ type: "caseText", field: "title", text: event.target.value })} required />
              </label>
              <label className="block text-sm">{ru ? "Адреса TRON и BTC, по одному на строку" : "TRON and BTC addresses, one per line"}
                <textarea className={`${field} font-mono`} value={addresses} rows={4} onBlur={finishGraphText} onChange={event => {
                  const addressText = event.target.value;
                  updateGraphHistory({ type: "edit", group: "addressText", apply: before => ({ ...before, addressText }) });
                }} />
              </label>
              <label className="block text-sm">{ru ? "Заметки" : "Notes"}
                <textarea className={field} value={draft.notes} maxLength={CASE_LIMITS.notes} rows={4}
                  onChange={event => updateGraphHistory({ type: "caseText", field: "notes", text: event.target.value })} />
              </label>
              <label className="block text-sm">{ru ? "Ссылка или ID проверки для добавления графа" : "Check URL or ID to attach its graph"}
                <input className={field} value={snapshot} maxLength={350} onChange={event => setSnapshot(event.target.value)} />
              </label>
              <button className={primary} formNoValidate={needsRetry} disabled={!needsRetry && !draft.title.trim() || conflict}>{needsRetry ? (ru ? "Повторить сохранение" : "Retry save") : (ru ? "Сохранить версию" : "Save version")}</button>
            </fieldset>
          </form>
        )}
        <CaseConclusion view={preview ?? current} lang={lang} readOnly={Boolean(preview)} busy={busy || Boolean(checkingAddress)}
          dirty={dirty || conflict} save={saveConclusion} refresh={async () => {
            setBusy(true);
            try { accept(await requestCases<CaseView>(endpoint, token)); }
            finally { setBusy(false); }
          }} />
        <CaseReviews view={preview ?? current} token={token} lang={lang} canAssign={!preview && !dirty && !conflict} />
      </div>
      <div hidden={section !== "versions"} className="space-y-5">
        {id && displayed > 0 && (preview ?? current)?.document.addresses.length ? <a className={button}
          href={withGraphReturn(href(graphCopyPath({ caseId: id, version: displayed }), lang), librarySearch)}>
          {ru ? `Копировать граф из версии ${displayed}` : `Copy graph from version ${displayed}`}
        </a> : null}
      {current && !requestedPreview && <details className="rounded-xl border border-rule px-4 py-2 text-sm">
        <summary className="cursor-pointer font-medium">{ru ? "Статус кейса" : "Case status"} · {current.item.archived
          ? (ru ? "В архиве" : "Archived") : current.item.closed ? (ru ? "Закрыт" : "Closed") : (ru ? "Открыт" : "Open")}</summary>
        <div className="mt-2 flex flex-wrap gap-2">
          {(current.item.archived ? ["restore"] as const : [current.item.closed ? "reopen" : "close", "archive"] as const).map(action =>
            <button key={action} type="button" className={button} disabled={busy || Boolean(checkingAddress) || (!locked && (meaningfulDraft || conflict))}
              onClick={() => void transition(action)}>{lifecycleLabels[action][ru ? 0 : 1]}</button>)}
        </div>
        {!locked && (meaningfulDraft || conflict) && <p className="mt-1 text-ink-soft">{ru ? "Сначала сохраните или разберите правки черновика." : "Save or resolve draft changes first."}</p>}
        {lifecycleError && <p role="alert" className="mt-2 text-warn">{lifecycleError}</p>}
      </details>}
        <aside className="glass h-fit rounded-xl p-5">
          <h3 className="font-semibold">{ru ? "История версий" : "Version history"}</h3>
          {current.version > 1 && <a className="text-sm text-brand underline" href="#case-version-changes" onClick={() => {
            const panel = window.document.querySelector<HTMLDetailsElement>("#case-version-changes");
            if (panel) panel.open = true;
          }}>{ru ? "Сравнить сохранённые версии" : "Compare saved versions"}</a>}
          <ul className="mt-3 divide-y divide-rule">
            {current.history.map(entry => (
              <li key={entry.version} className="py-2">
                <button type="button" className="text-brand underline disabled:no-underline disabled:opacity-60" disabled={busy || Boolean(checkingAddress) || displayed === entry.version} onClick={() => void showVersion(entry.version)}>
                  {ru ? "Версия" : "Version"} {entry.version}
                </button>
                {entry.lifecycle_action && <span className="ml-2 text-xs">{lifecycleHistory[entry.lifecycle_action][ru ? 0 : 1]}</span>}
                <p className="text-xs text-ink-soft">{fmtDateTime(entry.created_at, lang)} UTC</p>
              </li>
            ))}
          </ul>
          {displayed > 1 && !current.history.some(entry => entry.version === displayed - 1) && <button className={`${button} mt-2`} disabled={busy} onClick={() => void showVersion(displayed - 1)}>{ru ? "Предыдущая версия" : "Previous version"}</button>}
        </aside>
        {current.version > 1 && <CaseVersionChanges key={`${current.version}:${displayed}`} current={current} opened={preview ?? current} lang={lang}
          base={casePath(lang, id)} load={version => requestCases<CaseView>(`${endpoint}?version=${version}`, token)} />}
      </div>
      <div hidden={section !== "dossier"} className="space-y-5">
        <section className="glass space-y-3 rounded-xl p-4">
          <h3 className="font-semibold">{ru ? "Досье кейса" : "Case dossier"}</h3>
          <p className="text-sm text-ink-soft">{ru
            ? `Скачать сохранённую версию ${displayed}.`
            : `Download saved version ${displayed}.`}</p>
          <div className="flex flex-wrap gap-2">
            {DOSSIER_FORMATS.map(format => <button type="button" key={format} className={button}
              disabled={Boolean(exporting) || busy || (format === "xlsx" && !preview && dirty)}
              onClick={() => void downloadDossier(format)}>{exporting === format ? `${format.toUpperCase()}…` : format.toUpperCase()}</button>)}
          </div>
          <details className="text-sm text-ink-soft" open={receipt?.scope === `${id}/${displayed}/${lang}` || undefined}>
            <summary className="cursor-pointer">{ru ? "Как проверить ZIP без сети" : "How to verify the ZIP offline"}</summary>
            <p className="mt-2">{ru ? "Скачайте ZIP, квитанцию и файл проверки. Откройте файл проверки в браузере и выберите в нём ZIP и квитанцию." : "Download the ZIP, checksum receipt and verifier. Open the verifier in your browser and select the ZIP and receipt."}</p>
            <a href={`/verify-case.html?lang=${lang}`} download="wallet-checker-verify.html" className="text-brand underline">{ru ? "Скачать файл проверки" : "Download offline verifier"}</a>
            {receipt?.scope === `${id}/${displayed}/${lang}` && <p className="mt-2 break-all">SHA-256 {ru ? "описи" : "of manifest"} · <code>{receipt.manifest}</code><br />
              <a className="text-brand underline" download={`wallet-case-${id}-v${displayed}-${lang}-receipt.json`}
                href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify({caseId:id,version:displayed,lang,
                  manifest_sha256:receipt.manifest, archive_sha256:receipt.archive}))}`}>{ru ? "Скачать квитанцию" : "Download checksum receipt"}</a>
            </p>}
          </details>
        </section>
      </div>
      <div hidden={section !== "assistant"} className="space-y-5">
        <CaseAssistant key={`assistant:${displayed}`} view={preview ?? current} lang={lang} threadId={initialVersion === displayed ? threadId : undefined} />
      </div>
      </>}
    </div>
  );
}
