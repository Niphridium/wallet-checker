import { useId, useMemo, useRef, useState } from "react";
import { AnalyzeTransactionLink } from "@/components/AnalyzeTransactionLink";
import { fmtDate, fmtDateTime, getDict, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import { graphTransactionsCsv } from "@/lib/risk/graph-transactions-csv";
import { graphNodeTransfers, type GraphEdge, type GraphTransaction } from "@/lib/risk/graph";
import { connectionCountText, emptyTransferFilter, formatGraphUnits, graphTransactionsUnits, graphVolumeUnits, parseTransferFilter, transferTimeMatches } from "@/lib/risk/graph-transfer-filter";
import { graphTransferDays, graphTransferPeriod, graphTxTime, graphTxUnits, orderGraphTransactions, type GraphTxOrder } from "@/lib/risk/graph-timeline";

import { graphTransferLeg } from "@/lib/risk/graph-indirect";
import { TransferUsdEstimate } from "./TransferUsdEstimate";
import { CASE_ANNOTATION_TEXT, CASE_ANNOTATION_LIMIT, type CaseAnnotation, type TransferUsdQuote } from "@/lib/cases/annotations";

import { savedTransferEstimate } from "@/lib/cases/transfer-estimate";

type SearchHit = { txId?: string };

const defaultTableView = { amount: true, date: true, actions: true, compact: false };
type TableView = typeof defaultTableView;
const viewKey = "wallet-checker.transfer-table.v1";

function readTableView(): TableView {
  try {
    const stored = JSON.parse(localStorage.getItem(viewKey) ?? "null");
    const view = { ...defaultTableView };
    for (const key of Object.keys(view) as (keyof TableView)[]) {
      if (typeof stored?.[key] === "boolean") view[key] = stored[key];
    }
    return view;
  } catch {
    return defaultTableView;
  }
}

export function ConnectionPeriod({ edge, lang }: { edge: GraphEdge; lang: Lang }) {
  const { first, last, undated } = graphTransferPeriod(edge);
  const ru = lang === "ru";
  if (first === undefined || last === undefined) return <>{ru ? "Даты неизвестны" : "Dates unknown"}</>;
  const start = fmtDate(first, lang), end = fmtDate(last, lang);
  return <>{start}{start !== end && " – " + end}{undated > 0 && <span className="block text-ink-soft">
    {ru ? "Без даты" : "Undated"} · {undated}</span>}</>;
}

export function GraphEdgeTransactions({ edge, lang, hit, annotate, annotations = [], valueTransfer, pathStep, pickTransfer }: { edge: GraphEdge; lang: Lang; hit?: SearchHit; annotations?: CaseAnnotation[]; valueTransfer?: (txId: string, quote: TransferUsdQuote, existing?: CaseAnnotation) => void; pathStep?: string; pickTransfer?: (tx: GraphTransaction) => void; annotate?: (txId: string, text: string) => void }) {
  const ru = lang === "ru";
  const locale = getDict(lang).locale;
  const [noting, setNoting] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [tableView, setTableView] = useState(readTableView);
  function changeTableView(view: TableView) {
    setTableView(view);
    try { localStorage.setItem(viewKey, JSON.stringify(view)); } catch { /* Keep the view for this session. */ }
  }
  const [timelineOpen, setTimelineOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const counts = useMemo(() => graphNodeTransfers(edge.source, [edge]), [edge]);
  const days = useMemo(() => graphTransferDays(edge), [edge]);
  const coverage = useMemo(() => {
    const total = graphVolumeUnits(edge);
    const observed = graphTransactionsUnits(edge.transactions ?? [], edge.asset);
    return total !== undefined && observed !== undefined && observed < total ? { total, observed } : undefined;
  }, [edge]);
  const [picked, setPicked] = useState<{ day: number | null; edge: GraphEdge; hit?: SearchHit }>();
  const selected = picked?.edge === edge && picked.hit === hit ? days.find(group => group.day === picked.day) : undefined;
  const rows = selected?.transactions ?? days.flatMap(group => group.transactions);
  const [sort, setSort] = useState<{ order: GraphTxOrder; hit?: SearchHit }>({ order: "newest" });
  const sorted = orderGraphTransactions(rows, sort.order, edge.asset);
  const found = hit !== sort.hit && hit?.txId && sorted.find(tx => tx.txId === hit.txId);
  const ordered = found ? [found, ...sorted.filter(tx => tx !== found)] : sorted;
  const [query, setQuery] = useState("");
  const [filtersHidden, setFiltersHidden] = useState(false);
  const filtersId = useId();
  const [range, setRange] = useState({ from: "", through: "" });
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [previousHit, setPreviousHit] = useState(hit);
  if (hit !== previousHit) {
    setPreviousHit(hit);
    setFiltersHidden(false);
    setNoting(undefined);
    setQuery("");
    setRange({ from: "", through: "" });
    setChecked(new Set());
  }
  const needle = query.trim().toLowerCase();
  const rangeActive = Boolean(range.from || range.through);
  const parsed = parseTransferFilter({ ...emptyTransferFilter, ...range });
  const matches = "filter" in parsed ? ordered.filter(tx =>
    tx.txId.toLowerCase().includes(needle) && transferTimeMatches(graphTxTime(tx), parsed.filter)) : [];
  function changeRange(from: string, through: string) {
    setRange({ from, through });
    setPicked(undefined);
    setChecked(new Set());
  }
  const marked = matches.filter(tx => checked.has(tx.txId));
  const allChecked = matches.length > 0 && marked.length === matches.length;
  function download(transactions: GraphTransaction[]) {
    const blob = new Blob([graphTransactionsCsv(edge, transactions, annotations)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `transfers-${edge.asset ?? "snapshot"}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const max = days.reduce((largest, group) => group.units !== undefined && group.units > largest ? group.units : largest, BigInt(0));
  const dateLabel = (day: number | null) => day === null ? (ru ? "Без даты" : "Undated") : fmtDate(day || 1, lang);
  const sum = (units?: bigint) => units !== undefined && edge.asset
    ? formatGraphUnits(units.toString(), edge.asset, locale) + " " + edge.asset : "—";
  if (!days.length) return <p className="mt-2 text-sm text-ink-soft">{ru ? "В снимке сохранён только объём связи. Даты и хеши переводов неизвестны." : "This snapshot contains only the connection volume. Transfer dates and hashes are unknown."}</p>;
  const propertyLabels = {
    amount: ru ? "Сумма" : "Amount",
    date: ru ? "Дата, UTC" : "Date, UTC",
    actions: ru ? "Действия" : "Actions",
  };
  const properties = Object.keys(propertyLabels) as (keyof typeof propertyLabels)[];
  const columns = "md:grid md:items-baseline md:gap-x-4";
  const gridStyle = { gridTemplateColumns: [
    "minmax(0,1fr)", tableView.amount && "minmax(7rem,0.45fr)",
    tableView.date && "minmax(8rem,0.45fr)", tableView.actions && "8rem",
  ].filter(Boolean).join(" ") };
  const undatedMatches = days.find(group => group.day === null)?.transactions.filter(tx => tx.txId.toLowerCase().includes(needle)).length ?? 0;
  const content = <>
    <p className="mt-2 text-sm">{ru ? "Даты сохранённых переводов (UTC)" : "Saved transfer dates (UTC)"} · <ConnectionPeriod edge={edge} lang={lang} /></p>
    <p className="text-xs font-semibold">{connectionCountText(edge, ru)}</p>
    <p className="text-xs text-ink-soft">{ru ? "Уникальные хеши" : "Distinct transaction hashes"} · {counts.hashes}
      {edge.asset === "USDT" && <> · {ru ? "События USDT с индексом" : "Indexed USDT events"} · {counts.indexedEvents}
        {counts.unindexedHashes > 0 && <> · {ru ? "Хеши с неполным перечнем индексов" : "Hashes with incomplete event indexes"} · {counts.unindexedHashes}</>}</>}
    </p>
    {coverage && <p className="mt-2 rounded-md border border-rule px-3 py-2 text-sm">
      {ru ? "Сумма переводов с сохранённым хешем" : "Amount covered by saved hashes"} · {sum(coverage.observed)} {ru ? "из" : "of"} {sum(coverage.total)}
    </p>}
    <details open={timelineOpen} className="mt-3 rounded-lg border border-rule text-sm">
      <summary className="cursor-pointer px-3 py-2 font-medium" onClick={event => { event.preventDefault(); setTimelineOpen(!timelineOpen); }}>{ru ? "Хронология переводов" : "Transfer timeline"}</summary>
      <p className="px-3 text-xs text-ink-soft">{ru ? "Сумма и число транзакций по дням UTC. Выберите день, чтобы открыть его транзакции." : "Amount and transaction count by UTC day. Select a day to see its transactions."}</p>
      <div className="my-2 max-h-56 overflow-auto px-1">
        {days.map(group => <button type="button" key={group.day ?? "undated"} aria-pressed={selected === group}
          className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-surface-2 aria-pressed:bg-surface-2"
          onClick={() => { setRange({ from: "", through: "" }); setPicked(selected === group ? undefined : { day: group.day, edge, hit }); setChecked(new Set()); }}>
          <span className="flex flex-wrap justify-between gap-x-2">
            <span>{dateLabel(group.day)}</span><span className="tabular-nums">{sum(group.units)}</span>
          </span>
          <span className="block text-xs text-ink-soft">{ru ? "Транзакций" : "Transactions"}: {group.transactions.length}</span>
          {group.units !== undefined && max > BigInt(0) && <span aria-hidden="true" className="mt-1 block h-1 rounded bg-rule">
            <span className="block h-full rounded bg-brand" style={{ width: Number(group.units * BigInt(10000) / max) / 100 + "%", minWidth: group.units > BigInt(0) ? 2 : 0 }} />
          </span>}
        </button>)}
      </div>
    </details>
    {selected && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
      <span>{dateLabel(selected.day)} · {ru ? "Транзакций" : "Transactions"}: {selected.transactions.length}</span>
      <button type="button" className="text-brand underline" onClick={() => { setPicked(undefined); setChecked(new Set()); }}>{ru ? "Все даты" : "All dates"}</button>
    </div>}
    {rows.length > 1 && <label className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
      {ru ? "Порядок" : "Order"}
      <select className="min-w-0 rounded-md border border-rule bg-paper px-2 py-1.5 text-ink" value={sort.order}
        onChange={event => setSort({ order: event.target.value as GraphTxOrder, hit })}>
        <option value="newest">{ru ? "Сначала новые" : "Newest first"}</option>
        <option value="oldest">{ru ? "Сначала ранние" : "Oldest first"}</option>
        {edge.asset && <option value="largest">{ru ? "Сначала крупные" : "Largest first"}</option>}
        {edge.asset && <option value="smallest">{ru ? "Сначала мелкие" : "Smallest first"}</option>}
      </select>
    </label>}
    {expanded && <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
      <button type="button" className="min-h-9 rounded-md border border-rule px-2" aria-expanded={!filtersHidden} aria-controls={filtersId}
        onClick={() => setFiltersHidden(!filtersHidden)}>{filtersHidden
          ? (ru ? "Показать фильтры" : "Show filters") : (ru ? "Скрыть фильтры" : "Hide filters")}</button>
      {filtersHidden && (needle || rangeActive) && <>
        <span className="break-all text-ink-soft">{[
          needle && (ru ? "Хеш " : "Hash ") + needle,
          rangeActive && (range.from || "…") + " – " + (range.through || "…") + " UTC",
        ].filter(Boolean).join(" · ")}</span>
        <button type="button" className="min-h-9 text-brand underline" onClick={() => {
          setQuery(""); setRange({ from: "", through: "" }); setChecked(new Set());
        }}>{ru ? "Сбросить фильтры" : "Clear filters"}</button>
      </>}
    </div>}
    <div id={filtersId} hidden={expanded && filtersHidden}>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <label className="min-w-0 grow">
          <span className="block pb-1 text-ink-soft">{ru ? "Найти по хешу" : "Find by hash"}</span>
          <input type="search" value={query} onChange={event => { setQuery(event.target.value); setChecked(new Set()); }}
            className="w-full rounded-md border border-rule bg-paper px-2 py-2 font-mono" />
        </label>
      </div>
      <details className="mt-2 rounded-md border border-rule px-2 py-1.5 text-xs">
        <summary className="cursor-pointer">{ru ? "Период переводов (UTC)" : "Transfer date range (UTC)"}
          {rangeActive && <span className="ml-2 text-ink-soft">{range.from || "…"} – {range.through || "…"}</span>}
        </summary>
        <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2">
          <label>{ru ? "С даты" : "From date"}
            <input type="date" className="mt-1 block w-full min-w-0 rounded border border-rule bg-paper px-2 py-1.5" value={range.from}
              onChange={event => changeRange(event.target.value, range.through)} />
          </label>
          <label>{ru ? "По дату включительно" : "Through date (inclusive)"}
            <input type="date" className="mt-1 block w-full min-w-0 rounded border border-rule bg-paper px-2 py-1.5" value={range.through}
              onChange={event => changeRange(range.from, event.target.value)} />
          </label>
        </div>
        {rangeActive && <button type="button" className="mt-2 text-brand underline" onClick={() => changeRange("", "")}>
          {ru ? "Сбросить период" : "Clear date range"}</button>}
      </details>
    </div>
    {"error" in parsed && <p role="alert" className="mt-2 text-xs text-warn">{ru ? "Проверьте порядок дат." : "Check the date order."}</p>}
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={allChecked} disabled={!matches.length}
          onChange={() => setChecked(allChecked ? new Set() : new Set(matches.map(tx => tx.txId)))} />
        {ru ? "Выбрать все найденные" : "Select all matches"}
      </label>
      <button type="button" className="text-brand underline disabled:text-ink-soft" disabled={!matches.length}
        onClick={() => download(matches)}>{ru ? "CSV найденных" : "Export matches CSV"} ({matches.length})</button>
      <button type="button" className="text-brand underline disabled:text-ink-soft" disabled={!marked.length}
        onClick={() => download(marked)}>{ru ? "CSV выбранных" : "Export selected CSV"} ({marked.length})</button>
    </div>
    {matches.length > 0 && edge.asset && (rangeActive || needle || selected || marked.length > 0) &&
      <p aria-live="polite" className="mt-2 text-xs tabular-nums">
        {ru ? "Сумма найденных" : "Matching amount"} · {sum(graphTransactionsUnits(matches, edge.asset))}
        {marked.length > 0 && <> · {ru ? "Сумма выбранных" : "Selected amount"} · {sum(graphTransactionsUnits(marked, edge.asset))}</>}
      </p>}
    {rangeActive && "filter" in parsed && undatedMatches > 0 && <p className="mt-2 text-xs text-ink-soft">
      {ru ? "Исключено из периода из-за отсутствия даты" : "Excluded from this period because the date is unknown"} · {undatedMatches}
    </p>}
    {!matches.length && "filter" in parsed && <p role="status" className="mt-2 text-sm">{rangeActive
      ? (ru ? "За выбранный период совпадений нет." : "No matching transfers in this period.")
      : (ru ? "Совпадений по хешу нет." : "No matching transaction hashes.")}</p>}
    {expanded && <details className="mt-3 rounded-md border border-rule px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">{ru ? "Вид таблицы" : "Table display"}</summary>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-5 gap-y-2">
        <fieldset className="flex flex-wrap gap-x-3">
          <legend className="mb-1 text-xs text-ink-soft">{ru ? "Столбцы" : "Columns"}</legend>
          {properties.map(key => <label key={key} className="inline-flex min-h-9 items-center gap-1.5">
            <input type="checkbox" checked={tableView[key]} onChange={event => changeTableView({ ...tableView, [key]: event.target.checked })} />
            {propertyLabels[key]}</label>)}
        </fieldset>
        <label className="inline-flex min-h-9 items-center gap-1.5"><input type="checkbox" checked={tableView.compact}
          onChange={event => changeTableView({ ...tableView, compact: event.target.checked })} />
          {ru ? "Компактные строки" : "Compact rows"}</label>
        <button type="button" className="min-h-9 text-brand underline" onClick={() => changeTableView(defaultTableView)}>
          {ru ? "Сбросить вид таблицы" : "Reset table display"}</button>
      </div>
    </details>}
    {expanded && matches.length > 0 && <div aria-hidden="true" style={gridStyle} className={`mt-4 hidden border-b border-rule pb-2 text-xs text-ink-soft ${columns}`}>
      <span>{ru ? "Хеш транзакции" : "Transaction hash"}</span>
      {properties.map(key => tableView[key] && <span key={key}>{propertyLabels[key]}</span>)}
    </div>}
    <ul aria-label={ru ? "Транзакции по связи" : "Transactions on this connection"} className={expanded ? "mt-3 divide-y divide-rule text-sm" : "mt-2 max-h-60 space-y-2 overflow-auto text-sm"}>
      {matches.map(tx => {
        const time = graphTxTime(tx);
        const units = graphTxUnits(tx, edge.asset)?.toString();
        const transferAt = time === undefined ? undefined : new Date(time).toISOString();
        const estimate = savedTransferEstimate(annotations, edge, tx)?.annotation;
        return <li key={tx.txId} style={expanded ? gridStyle : undefined} aria-current={tx.txId === hit?.txId || undefined} className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 aria-[current=true]:border-l-2 aria-[current=true]:border-brand aria-[current=true]:pl-2 ${expanded ? columns + (tableView.compact ? " py-1" : " py-3") : ""}`}>
          <div className={expanded ? "flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1" : "contents"}>
            <input type="checkbox" checked={checked.has(tx.txId)} aria-label={(ru ? "Выбрать " : "Select ") + tx.txId}
              onChange={event => {
                const next = new Set(checked);
                if (event.target.checked) next.add(tx.txId);
                else next.delete(tx.txId);
                setChecked(next);
              }} />
            {edge.asset ? <a className="min-w-0 break-all font-mono text-brand underline" target="_blank" rel="noreferrer"
              href={transactionUrl({ txId: tx.txId, asset: edge.asset })}>{tx.txId}</a> : <span className="break-all font-mono">{tx.txId}</span>}
            <CopyHash txId={tx.txId} ru={ru} />
          </div>
          {(!expanded || tableView.amount) && <span>{!edge.asset && Number.isFinite(tx.amount) ? tx.amount.toLocaleString(locale, { maximumFractionDigits: 8 }) : sum(graphTxUnits(tx, edge.asset))}</span>}
          {(!expanded || tableView.date) && <span className="text-ink-soft">{time === undefined ? dateLabel(null) : fmtDateTime(new Date(time).toISOString(), lang) + " UTC"}</span>}
          {(!expanded || tableView.actions) && <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <AnalyzeTransactionLink lang={lang} txId={tx.txId} chain={edge.asset === "BTC" ? "bitcoin" : edge.asset ? "tron" : undefined} />
            {pickTransfer && graphTransferLeg(edge, tx) && <button type="button" className="text-xs text-brand underline"
              onClick={() => { pickTransfer(tx); if (expanded) dialog.current?.close(); }}>{pathStep}</button>}
            {annotate && /^[a-f0-9]{64}$/i.test(tx.txId) && <button type="button" aria-expanded={noting === tx.txId}
              aria-label={(ru ? "Аннотировать перевод " : "Annotate transfer ") + tx.txId} className="text-xs text-brand underline"
              onClick={() => setNoting(noting === tx.txId ? undefined : tx.txId)}>{ru ? "Аннотировать" : "Annotate"}</button>}
          </div>}
          {edge.asset && units !== undefined && transferAt && /^[a-f0-9]{64}$/i.test(tx.txId) && <TransferUsdEstimate
            asset={edge.asset} units={units} transferAt={transferAt} quote={estimate?.usdQuote} ru={ru}
            apply={valueTransfer && (estimate || annotations.length < CASE_ANNOTATION_LIMIT) ? value => valueTransfer(tx.txId, value, estimate) : undefined} />}
          {annotate && noting === tx.txId && <form className="col-span-full grid basis-full gap-2 rounded-md border border-rule p-2" onSubmit={event => {
            event.preventDefault();
            const text = String(new FormData(event.currentTarget).get("note") ?? "").trim();
            if (text) annotate(tx.txId, text);
          }}>
            <label>{ru ? "Текст аннотации" : "Annotation text"}
              <textarea autoFocus name="note" required maxLength={CASE_ANNOTATION_TEXT} rows={2} className="mt-1 block w-full rounded border border-rule bg-paper px-2 py-1" />
            </label>
            <button type="submit" className="justify-self-start rounded border border-rule px-3 py-2">{ru ? "Добавить на граф" : "Add to graph"}</button>
          </form>}
          {edge.asset === "USDT" && Boolean(tx.eventCount) && !tx.indexedEvents?.length &&
            <span className="col-span-full basis-full text-ink-soft">{ru ? "Событий перевода" : "Transfer events"}: {tx.eventCount}</span>}
          {edge.asset === "USDT" && tx.indexedEvents && tx.indexedEvents.length > 0 && <details className="col-span-full basis-full rounded-md border border-rule px-2">
            <summary className="cursor-pointer py-2">{ru ? "События USDT" : "USDT events"} · {tx.indexedEvents.length}</summary>
            <dl className="divide-y divide-rule pb-2 text-xs">{tx.indexedEvents.map(event =>
              <div key={event.index} className="flex flex-wrap justify-between gap-x-3 py-1">
                <dt>{ru ? "Индекс события" : "Event index"} {event.index}</dt>
                <dd className="tabular-nums">{/^\d{1,81}$/.test(event.amountUnits) ? formatGraphUnits(event.amountUnits, "USDT", locale) + " USDT" : "—"}</dd>
              </div>)}</dl>
          </details>}
        </li>;
      })}
    </ul>
  </>;
  return <>
    <button type="button" aria-haspopup="dialog" className="mt-2 rounded-md border border-rule px-3 py-2 text-sm font-medium hover:bg-surface-2"
      onClick={() => { dialog.current?.showModal(); setExpanded(true); }}>
      {ru ? "Развернуть переводы" : "Expand transfers"}
    </button>
    {!expanded && content}
    <dialog ref={dialog} aria-labelledby={headingId} onClose={() => setExpanded(false)}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.close();
      }}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[min(64rem,95vw)] max-w-none overflow-y-auto overscroll-contain rounded-xl border border-rule bg-paper text-left text-ink shadow-xl backdrop:bg-black/65">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-rule bg-paper px-4 py-3 sm:px-6">
        <h3 id={headingId} className="text-lg font-semibold">{ru ? "Переводы по связи" : "Connection transfers"}</h3>
        <button type="button" onClick={() => dialog.current?.close()} className="rounded-md border border-rule px-3 py-2 text-sm">
          {ru ? "Закрыть" : "Close"}
        </button>
      </header>
      {expanded && <div className="min-w-0 p-4 sm:px-6">
        <dl className="grid gap-3 rounded-lg bg-surface-2 p-3 text-sm sm:grid-cols-2">
          {[[ru ? "Отправитель" : "Sender", edge.source], [ru ? "Получатель" : "Recipient", edge.target]].map(([label, id]) =>
            <div key={label} className="min-w-0"><dt className="text-xs text-ink-soft">{label}</dt>
              <dd className="mt-1 break-all font-mono">{id.replace(/^a:/, "")}</dd></div>)}
        </dl>
        <p className="mt-3 text-sm font-medium">{ru ? "Объём связи" : "Connection volume"} · {sum(graphVolumeUnits(edge))}</p>
        {content}
      </div>}
    </dialog>
  </>;
}

function CopyHash({ txId, ru }: { txId: string; ru: boolean }) {
  const [status, setStatus] = useState<"idle" | "copied" | "manual">("idle");
  return <>
    <button type="button" className="text-xs text-brand underline" onClick={async () => {
      try {
        await navigator.clipboard.writeText(txId);
        setStatus("copied");
      } catch {
        setStatus("manual");
      }
    }}>{ru ? "Копировать хеш" : "Copy hash"}</button>
    {status === "copied" && <span role="status" className="text-xs">{ru ? "Хеш скопирован" : "Hash copied"}</span>}
    {status === "manual" && <label className="w-full text-xs">{ru ? "Скопируйте хеш вручную" : "Copy hash manually"}
      <input readOnly value={txId} ref={input => { input?.select(); }} className="w-full rounded border border-rule bg-paper px-2 py-1 font-mono" />
    </label>}
  </>;
}
