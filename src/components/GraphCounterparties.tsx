import { useMemo, useRef, useState } from "react";
import { fmtDate, getDict, type Lang } from "@/lib/i18n";
import type { CounterpartyCategory, GraphCategoryObservation, GraphAssessment, GraphEdge, GraphNode } from "@/lib/risk/graph";
import { shortAddr } from "@/lib/risk/graph";
import type { CaseAnnotation } from "@/lib/cases/annotations";
import { connectionUsdLabel, connectionUsdEstimate } from "@/lib/cases/transfer-estimate";
import { counterpartyCsv } from "@/lib/risk/graph-counterparties-csv";
import { categoryNames, observationsByPeer, graphCounterpartyRows, peerMonth, sortCounterpartyRows, type Peer, type PeerOrder } from "@/lib/risk/graph-counterparties";
import { formatGraphUnits } from "@/lib/risk/graph-transfer-filter";
import type { CaseNodeViews } from "@/lib/cases/model";

export function GraphCounterparties({ id, edges, nodes, views, observations, assessments, visible, lang, toggle, locked, inspect, showTransfers, open: selectConnection, branch, usdAnnotations }: {
  id: string; edges: GraphEdge[]; nodes: ReadonlyMap<string, GraphNode>; views?: CaseNodeViews;
  usdAnnotations?: CaseAnnotation[]; observations?: GraphCategoryObservation[];
  assessments: ReadonlyMap<string, GraphAssessment>; visible: ReadonlyMap<string, GraphNode>; lang: Lang;
  toggle: (peer: GraphNode, show: boolean) => void; locked: (peer: GraphNode) => boolean;
  inspect: (peer: GraphNode) => void; open: (edge: GraphEdge, hash?: string) => void;
  showTransfers: (scope: { id: string; label: string; asset?: string }) => void;
  branch?: { action: (address:string) => "load" | "show" | undefined; pending?: string; expand: (address:string) => void };
}) {
  const ru = lang === "ru";
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [reverse, setReverse] = useState(false);
  function open(edge: GraphEdge, hash?: string) {
    if (dialog.current?.open) dialog.current.close();
    selectConnection(edge, hash);
  }
  const [direction, setDirection] = useState<"all" | "received" | "sent">("all");
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<PeerOrder>("activity");
  const [category, setCategory] = useState<CounterpartyCategory | "all" | "unknown">("all");
  const byPeer = useMemo(() => observationsByPeer(observations ?? []), [observations]);
  const [limit, setLimit] = useState(20);
  const rows = useMemo(() => graphCounterpartyRows(id, edges, usdAnnotations), [id, edges, usdAnnotations]);
  const sorted = useMemo(() => sortCounterpartyRows(rows, order, reverse), [rows, order, reverse]);
  const displayed = sorted.filter(row => {
    const node = nodes.get(row.id);
    if (!node || (direction !== "all" && !row[direction].edges.length)) return false;
    const saved = byPeer.get(row.id) ?? [];
    if (category === "unknown" && saved.length) return false;
    if (category !== "all" && category !== "unknown" && !saved.some(item => item.category === category)) return false;
    const needle = query.trim().toLowerCase();
    return !needle || [node?.address, views?.[row.id]?.label, node?.label].some(value => value?.toLowerCase().includes(needle));
  });
  function download() {
    const content = counterpartyCsv(id, displayed, row => {
      const node = nodes.get(row.id);
      return { address: node?.address ?? row.id, label: views?.[row.id]?.label || node?.label,
        observations: byPeer.get(row.id) ?? [], visible: visible.has(row.id) };
    });
    const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `counterparties-${id.replace(/^a:/, "")}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (!rows.length && !expanded) return <p role="status" className="mt-2 text-sm text-ink-soft">{ru
    ? "Для этого адреса в текущем виде графа нет контрагентов." : "No counterparties for this address in the current graph view."}</p>;
  const last = rows.reduce((time, row) => Math.max(time, row.last ?? 0), 0);
  const months = last ? Array.from({ length: 6 }, (_, i) => peerMonth(last) - 5 + i) : [];
  const dict = getDict(lang);
  const caption = ru ? "Контрагенты адреса" : "Address counterparties";
  const columns = "md:grid-cols-[minmax(10rem,1.6fr)_minmax(6rem,1fr)_minmax(6rem,1fr)_minmax(6rem,.9fr)_minmax(11rem,1.3fr)]";
  const headings: [PeerOrder, string][] = [["address",ru ? "Контрагент" : "Counterparty"], ["sent",ru ? "Отправлено" : "Sent"], ["received",ru ? "Получено" : "Received"], ["transfers",ru ? "Переводы" : "Transfers"], ["activity",ru ? "Активность" : "Activity"]];
  const filters = <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] items-end gap-2 py-1 text-xs">
      <label>{ru ? "Категория" : "Category"}
        <select className="mt-1 w-full rounded-md border border-rule bg-paper px-2 py-2" value={category}
          onChange={e => { setCategory(e.target.value as typeof category); setLimit(20); }}>
          <option value="all">{ru ? "Все категории" : "All categories"}</option>
          {Object.entries(categoryNames).map(([key, name]) => <option key={key} value={key}>{name[lang]}</option>)}
          <option value="unknown">{ru ? "Без сохранённой категории" : "No saved category"}</option>
        </select>
      </label>
      <label>{ru ? "Порядок" : "Order"}
        <select className="mt-1 block w-full min-w-0 rounded-md border border-rule bg-paper px-2 py-2" value={order}
          onChange={e => { setOrder(e.target.value as PeerOrder); setReverse(false); setLimit(20); }}>
          <option value="activity">{ru ? "Дата активности" : "Activity date"}</option>
          <option value="transfers">{ru ? "Число переводов" : "Transfer count"}</option>
          <option value="hashes">{ru ? "Число хешей" : "Hash count"}</option>
          <option value="sent">{usdAnnotations ? (ru ? "Оценка отправлений, USD" : "Sent value in USD") : (ru ? "По отправленной сумме" : "Sent per asset")}</option>
          <option value="received">{usdAnnotations ? (ru ? "Оценка поступлений, USD" : "Received value in USD") : (ru ? "По полученной сумме" : "Received per asset")}</option>
          <option value="address">{ru ? "По адресу" : "Address"}</option>
        </select>
      </label>
      <label>{ru ? "Направление сортировки" : "Sort direction"}
        <select className="mt-1 block w-full rounded-md border border-rule bg-paper px-2 py-2"
          value={((order === "address") !== reverse) ? "ascending" : "descending"}
          onChange={event => { setReverse((event.target.value === "ascending") !== (order === "address")); setLimit(20); }}>
          <option value="descending">{ru ? "По убыванию" : "Descending"}</option>
          <option value="ascending">{ru ? "По возрастанию" : "Ascending"}</option>
        </select>
      </label>
    <button type="button" disabled={!displayed.length} className="min-h-9 text-xs text-brand underline disabled:opacity-50" onClick={download}>
      {ru ? "Скачать CSV" : "Download CSV"} · {displayed.length}
    </button>
  </div>;
  const content = <section aria-label={caption} className="mt-3 min-w-0 space-y-2 border-t border-rule pt-3">
    <div className="text-xs">
      <label className="min-w-0 flex-1">{ru ? "Адрес или метка" : "Address or label"}
        <input type="search" value={query} onChange={e => { setQuery(e.target.value); setLimit(20); }}
          className="mt-1 w-full rounded-md border border-rule bg-paper px-2 py-2" />
      </label>
    </div>
    <div role="group" aria-label={ru ? "Направление переводов" : "Transfer direction"} className="flex flex-wrap gap-1 text-xs">
      {(["all", "received", "sent"] as const).map(key => <button key={key} type="button" aria-pressed={direction === key}
        onClick={() => { setDirection(key); setLimit(20); }}
        className="min-h-9 rounded-md border border-rule px-2 aria-pressed:border-brand aria-pressed:bg-surface-2 aria-pressed:text-brand">
        {key === "all" ? (ru ? "Все" : "All") : key === "received" ? (ru ? "Отправители" : "Senders") : (ru ? "Получатели" : "Recipients")}
      </button>)}
    </div>
    {expanded ? filters : <details className="rounded-md border border-rule px-2 text-xs">
      <summary className="cursor-pointer py-2.5">{ru ? "Фильтры и сортировка" : "Filters and sorting"}{category !== "all" || order !== "activity" || reverse ? (ru ? " · изменены" : " · modified") : ""}</summary>
      {filters}
    </details>}
    {!displayed.length && <p role="status" className="text-xs">{ru ? "Совпадений нет." : "No matches."}</p>}
    {expanded && <div className={"hidden gap-3 border-b border-rule px-2 md:grid " + columns}>
      {headings.map(([key,label]) => <button key={key} type="button" className="min-h-9 text-left text-xs text-ink-soft hover:text-ink"
        onClick={() => { setReverse(order === key && !reverse); setOrder(key); setLimit(20); }}>
        {label}{order === key && ((key === "address") !== reverse ? " ↑" : " ↓")}
      </button>)}
    </div>}
    <ul aria-label={caption} className={expanded ? "space-y-2 md:space-y-0" : "max-h-96 space-y-2 overflow-auto"}>
      {displayed.slice(0, limit).map(row => {
        const peer = nodes.get(row.id);
        if (!peer) return null;
        const address = peer.address ?? row.id;
        const name = views?.[row.id]?.label || peer.label;
        const assessment = assessments.get(address);
        const shown = visible.has(row.id);
        const expand = peer.address && branch?.action(peer.address);
        const expandPeer = expand && peer.address && <button type="button" className="min-h-9 text-brand underline"
            disabled={Boolean(branch?.pending)} onClick={() => branch?.expand(address)}>
            {branch?.pending === address ? (ru ? "Открываем связи…" : "Opening connections…")
              : expand === "show" ? (ru ? "Показать сохранённые связи" : "Show saved connections")
              : (ru ? "Загрузить связи контрагента" : "Load counterparty connections")}
          </button>;
        const identity = <div className="flex min-h-11 items-center gap-1">
          <label className="grid min-h-11 min-w-9 cursor-pointer place-items-center" title={ru ? "На графе" : "On canvas"}>
            <input type="checkbox" className="size-4 accent-brand" checked={shown} disabled={locked(peer)}
              aria-label={(ru ? "На графе " : "On canvas ") + address} onChange={e => toggle(peer, e.target.checked)} />
          </label>
          <div className="min-w-0">
            <button type="button" className="min-h-10 break-words text-left font-medium text-brand underline"
              aria-label={(ru ? "Открыть контрагента " : "Open counterparty ") + address} title={address}
              onClick={() => { if (dialog.current?.open) dialog.current.close(); inspect(peer); }}>
              {name || shortAddr(address)}
            </button>
            {expanded && peer.address && <span className="block break-all font-mono text-ink-soft">{peer.address}</span>}
          </div>
        </div>;
        const attributes = <>
          {byPeer.get(row.id)?.map(item => <p key={item.category} className="mt-1 text-ink-soft">
            {categoryNames[item.category][lang]}{item.observedAt && Number.isFinite(Date.parse(item.observedAt)) &&
              " · " + (ru ? "Дата снимка " : "Snapshot date ") + fmtDate(Date.parse(item.observedAt), lang) + " UTC"}
          </p>)}
          {assessment && <p className="mt-1 text-ink-soft">{ru ? "Оценка адреса" : "Address assessment"} · {assessment.score === null
            ? dict.verdict.insufficient : `${assessment.score}/100`}{assessment.score !== null && assessment.level && " · " + dict.level[assessment.level]}</p>}
        </>;
        const amounts = (
          <div className={"mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))] gap-x-2 gap-y-1 " + (expanded ? "md:contents" : "")}>
            {(["sent", "received"] as const).map(direction => {
              const flow = row[direction];
              if (!expanded && !flow.edges.length) return null;
              const title = direction === "sent" ? (ru ? "Отправлено" : "Sent") : (ru ? "Получено" : "Received");
              const number = row.asset && flow.units !== undefined ? formatGraphUnits(flow.units.toString(), row.asset, dict.locale) : undefined;
              const usd = usdAnnotations && (flow.edges.length ? connectionUsdLabel(flow.valuation?.estimate, ru) : (ru ? "Нет переводов" : "No transfers"));
              const amount = usd ?? (number === undefined ? "—" : number + " " + row.asset);
              const value = usd ?? (number === undefined ? "—" : <><span className="[overflow-wrap:anywhere]">{number}</span>{" "}<span className="whitespace-nowrap">{row.asset}</span></>);
              return <div key={direction} className="min-w-0"><span className={"block text-ink-soft " + (expanded ? "md:sr-only" : "")}>{expanded ? title : direction === "sent" ? (ru ? "Этому адресу →" : "To this peer →") : (ru ? "От этого адреса ←" : "From this peer ←")}</span>
                {flow.edges.length === 1 ? <button type="button" className="min-h-8 max-w-full text-left text-brand underline"
                  aria-label={title + " · " + amount} onClick={() => open(flow.edges[0])}>{value}</button>
                  : <span className="block py-2">{value}</span>}
                {flow.edges.length > 1 && <details><summary className="cursor-pointer text-brand">{ru ? "Из чего сумма" : "Amount breakdown"}</summary>
                  {flow.edges.map((edge, i) => <button key={edge.id} type="button" onClick={() => open(edge)} className="block min-h-8 text-left text-brand underline">
                    {usdAnnotations ? edge.asset + " · " + connectionUsdLabel(connectionUsdEstimate(usdAnnotations, edge), ru) : title + " · " + (i + 1)}
                  </button>)}
                </details>}
              </div>;
            })}
          </div>
        );
        const activity = <>
          <div><button type="button" className="min-h-9 text-left text-brand underline"
            onClick={() => {
              if (dialog.current?.open) dialog.current.close();
              showTransfers({ id: row.id, label: name || shortAddr(address), asset: row.asset });
            }}>{[...row.sent.edges, ...row.received.edges].every(edge => edge.asset === "BTC")
            ? (ru ? "Транзакции BTC" : "BTC transactions") : (ru ? "Переводы" : "Transfers")} · {row.count
              ? (row.count.exact ? "" : (ru ? "не менее " : "at least ")) + row.count.count
              : (ru ? "количество неизвестно" : "count unknown")}</button>
          {expanded && <p className="text-ink-soft">{ru ? "Хешей в снимке" : "Saved hashes"} · {row.hashes}</p>}
          </div>
        </>;
        return <li key={JSON.stringify([row.id,row.asset])} className={"rounded-lg border border-rule bg-paper p-2 text-xs " + (expanded ? "md:grid md:items-start md:gap-3 md:rounded-none md:border-x-0 md:border-t-0 md:py-3 " + columns : "")}>
          <div className="min-w-0">{identity}{expanded && <>{attributes}{expandPeer}</>}</div>
          {amounts}
          {activity}
          {expanded ? row.hashes > 0 && <PeerActivity row={row} months={months} lang={lang} open={open} /> : <details className="mt-1 border-t border-rule">
            <summary className="cursor-pointer py-2 text-ink-soft">{ru ? "Подробнее" : "Details"}</summary>
            <div className="space-y-1">{peer.address && <p className="break-all font-mono">{peer.address}</p>}{attributes}{expandPeer}
              <p>{ru ? "Хешей в снимке" : "Saved hashes"} · {row.hashes}</p>
              {row.hashes > 0 && <PeerActivity row={row} months={months} lang={lang} open={open} />}</div>
          </details>}
        </li>;
      })}
    </ul>
    {displayed.length > limit && <button type="button" className="text-brand underline" onClick={() => setLimit(n => n + 20)}>
      {ru ? "Ещё контрагенты" : "More counterparties"} · {Math.min(20, displayed.length - limit)}</button>}
  </section>;
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">{caption} · {new Set(rows.map(row => row.id)).size}</h4>
      <button type="button" aria-haspopup="dialog" className="min-h-8 rounded-md border border-rule px-2 text-xs" onClick={() => { dialog.current?.showModal(); setExpanded(true); }}>
        {ru ? "Развернуть таблицу" : "Expand table"}</button></div>
    {!expanded && <><p className="mt-1 text-xs text-ink-soft">{ru ? "Отметьте адрес, чтобы показать его на графе. Нажмите число переводов, чтобы посмотреть операции пары." : "Check an address to show it on the graph. Select the transfer count to see transactions between the two addresses."}</p>{content}</>}
    <dialog ref={dialog} aria-label={caption} onClose={() => setExpanded(false)}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); event.currentTarget.close(); } }}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[min(72rem,96vw)] max-w-none overflow-y-auto overscroll-contain rounded-xl border border-rule bg-paper text-ink backdrop:bg-black/65">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-rule bg-paper px-4 py-3">
        <div className="min-w-0"><h3 className="text-lg font-semibold">{caption}</h3>
          <p className="break-all font-mono text-xs text-ink-soft">{id.replace(/^a:/, "")}</p></div>
        <button type="button" className="min-h-9 rounded-md border border-rule px-3 text-sm" onClick={() => dialog.current?.close()}>{ru ? "Закрыть" : "Close"}</button>
      </header>
      {expanded && <div className="px-4 pb-4">{content}</div>}
    </dialog>
  </>;
}

function monthLabel(month: number) {
  return new Date(Date.UTC(Math.floor(month / 12), month % 12, 1)).toISOString().slice(0, 7);
}

function PeerActivity({ row, months, lang, open }: {
  row: Peer; months: number[]; lang: Lang; open: (edge: GraphEdge, hash: string) => void;
}) {
  const ru = lang === "ru";
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<number | null>();
  const [limit, setLimit] = useState(20);
  const periods = [...row.monthly.keys()].sort((a, b) => (b ?? -1) - (a ?? -1));
  const period = selected !== undefined && row.monthly.has(selected) ? selected : periods[0];
  const entries = row.monthly.get(period) ?? [];
  const label = (month: number | null) => month === null ? (ru ? "Без даты" : "Undated") : monthLabel(month);
  const peak = Math.max(1, ...months.map(month => row.monthly.get(month)?.length ?? 0));
  function show(month: number | null) {
    setSelected(month);
    setExpanded(true);
    setLimit(20);
  }
  return <div className="mt-1 space-y-1 text-ink-soft">
    {row.first !== undefined && row.last !== undefined && <>
      <p>{fmtDate(row.first, lang)}{fmtDate(row.first, lang) !== fmtDate(row.last, lang) && " – " + fmtDate(row.last, lang)} UTC</p>
      <div className="flex items-end gap-1" role="group" aria-label={ru ? "Хеши по месяцам" : "Hashes by month"}>
        {months.map(month => {
          const count = row.monthly.get(month)?.length ?? 0;
          const description = label(month) + " · " + count;
          return <button key={month} type="button" className="flex h-9 w-7 items-end rounded-sm pb-1 disabled:cursor-default"
            disabled={!count} title={description} aria-label={description} aria-pressed={expanded && period === month}
            onClick={() => show(month)}>
            <span className={count ? "w-full rounded-sm bg-brand" : "w-full bg-rule"}
              style={{ height: Math.max(1, 24 * count / peak) }} />
          </button>;
        })}
      </div>
      <p>{monthLabel(months[0])} – {monthLabel(months[months.length - 1])} UTC</p>
    </>}
    <button type="button" aria-expanded={expanded} className="min-h-9 text-brand underline" onClick={() => setExpanded(!expanded)}>
      {ru ? "Переводы по месяцам" : "Transfers by month"}</button>
    {expanded && <div>
      <label>{ru ? "Период перевода" : "Transfer period"}
        <select className="ml-2 rounded-md border border-rule bg-paper p-1" value={period ?? "undated"}
          onChange={event => show(event.target.value === "undated" ? null : Number(event.target.value))}>
          {periods.map(month => <option key={month ?? "undated"} value={month ?? "undated"}>{label(month)} · {row.monthly.get(month)?.length}</option>)}
        </select>
      </label>
      <ul className="mt-1 divide-y divide-rule">
        {entries.slice(0, limit).map(({ edge, hash }) => <li key={hash}>
          <button type="button" className="min-h-9 break-all text-left font-mono text-brand underline"
            onClick={() => open(edge, hash)}>{hash}</button>
        </li>)}
      </ul>
      {entries.length > limit && <button type="button" className="min-h-9 text-brand underline" onClick={() => setLimit(limit + 20)}>
        {ru ? "Ещё переводы" : "More transfers"}</button>}
    </div>}
  </div>;
}
