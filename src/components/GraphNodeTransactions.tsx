import { useMemo, useState } from "react";
import { fmtDateTime, getDict, type Lang } from "@/lib/i18n";
import { shortAddr, type GraphEdge, type graphNodeTransfers } from "@/lib/risk/graph";
import { graphTransferRowsCsv } from "@/lib/risk/graph-transactions-csv";
import { graphActivityBins, graphTxTime, graphTxUnits } from "@/lib/risk/graph-timeline";
import { emptyTransferFilter, formatGraphUnits, parseTransferFilter, transferTimeMatches } from "@/lib/risk/graph-transfer-filter";

import type { CaseAnnotation } from "@/lib/cases/annotations";
import { savedTransferEstimate } from "@/lib/cases/transfer-estimate";
import { TransferUsdEstimate } from "./TransferUsdEstimate";

type Props = {
  links: ReturnType<typeof graphNodeTransfers>["links"];
  address: string;
  scoped?: boolean;
  annotations: readonly CaseAnnotation[];
  lang: Lang;
  open: (edge: GraphEdge, hash: string) => void;
};

export function GraphNodeTransactions({ links, address, lang, open, annotations, scoped }: Props) {
  const ru = lang === "ru";
  const [direction, setDirection] = useState("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(20);
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [onlyUndated, setOnlyUndated] = useState(false);
  const [asset, setAsset] = useState("");
  const assets = new Set<string>(links.flatMap(link => link.edge.asset ? [link.edge.asset] : []));
  if (asset) assets.add(asset);
  const rows = useMemo(() => links.flatMap(({ edge, peer, direction }) => (edge.transactions ?? []).map(tx => ({
    edge, peer: peer.replace(/^a:/, ""), direction, tx, time: graphTxTime(tx),
  }))).sort((a, b) => (b.time ?? 0) - (a.time ?? 0) || a.tx.txId.localeCompare(b.tx.txId) || a.edge.id.localeCompare(b.edge.id)), [links]);
  const needle = query.trim();
  const found = rows.filter(row => (direction === "all" || direction === row.direction)
    && (!asset || row.edge.asset === asset)
    && (row.tx.txId.toLowerCase().includes(needle.toLowerCase()) || row.peer.includes(needle)));
  const bins = graphActivityBins(found);
  const peak = Math.max(1, ...bins.map(bin => bin.count));
  const period = parseTransferFilter({ ...emptyTransferFilter, from, through });
  const undated = found.filter(row => row.time === undefined);
  const matches = onlyUndated ? undated : "filter" in period ? found.filter(row => transferTimeMatches(row.time, period.filter)) : [];
  function dates(start: string, end: string) {
    setFrom(start);
    setThrough(end);
    setOnlyUndated(false);
    setLimit(20);
  }
  const missing = links.filter(link => !link.edge.transactions?.length && (!asset || link.edge.asset === asset)
    && (direction === "all" || direction === link.direction)).length;
  const titles: Record<string, string> = ru
    ? { all: "Все", in: "Входящие", out: "Исходящие", self: "Самопереводы" }
    : { all: "All", in: "Incoming", out: "Outgoing", self: "Self-transfers" };
  const locale = getDict(lang).locale;
  function download() {
    const url = URL.createObjectURL(new Blob([graphTransferRowsCsv(matches, annotations)], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `transfers-${address}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="mt-2 min-w-0 space-y-2">
    <p className="text-xs text-ink-soft">{scoped
      ? (ru ? "Переводы между выбранными адресами из снимка." : "Transfers between the selected addresses in this snapshot.")
      : (ru ? "Переводы по видимым связям в снимке. Если транзакция затронула несколько связей, для каждой показана своя строка." : "Transfers on visible connections in the snapshot. A transaction involving several connections has a row for each one.")}</p>
    <div className="flex flex-wrap gap-2 text-xs">
      <label className="min-w-0 grow">{ru ? "Хеш или адрес контрагента" : "Hash or counterparty address"}
        <input type="search" value={query} onChange={event => { setQuery(event.target.value); setLimit(20); }}
          className="mt-1 block w-full rounded-md border border-rule bg-paper px-2 py-2" /></label>
      <label>{ru ? "Направление" : "Direction"}
        <select className="mt-1 block rounded-md border border-rule bg-paper px-2 py-2" value={direction}
          onChange={event => { setDirection(event.target.value); setLimit(20); }}>
          {Object.entries(titles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      {(assets.size > 1 || asset) && <label>{ru ? "Актив" : "Asset"}
        <select className="mt-1 block rounded-md border border-rule bg-paper px-2 py-2" value={asset}
          onChange={event => { setAsset(event.target.value); setLimit(20); }}>
          <option value="">{ru ? "Все активы" : "All assets"}</option>
          {[...assets].sort().map(value => <option key={value} value={value}>{value}</option>)}
        </select></label>}
    </div>
    {bins.length > 0 && <figure className="rounded-md border border-rule p-2">
      <figcaption className="text-xs font-medium">{ru ? "Транзакции по времени" : "Transactions over time"} · UTC</figcaption>
      <div className="mt-2 flex h-14 items-end gap-px" role="group" aria-label={ru ? "Выбрать период" : "Select period"}>
        {bins.map(bin => {
          const label = bin.from + (bin.from === bin.through ? "" : " – " + bin.through) + " · " + bin.count;
          return <button type="button" key={bin.from} title={label} aria-label={label}
            aria-pressed={from === bin.from && through === bin.through} disabled={!bin.count}
            onClick={() => dates(bin.from, bin.through)} className="flex h-full min-w-0 flex-1 items-end rounded-sm hover:bg-surface-2 focus-visible:outline">
            <span className="w-full rounded-t-sm bg-brand" style={{ height: bin.count ? Math.max(5, 100 * bin.count / peak) + "%" : 1, opacity: bin.count ? 1 : 0.2 }} />
          </button>;
        })}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-ink-soft"><span>{bins[0].from}</span><span>{bins[bins.length - 1].through}</span></div>
    </figure>}
    {(bins.length > 0 || from || through || undated.length > 0 || onlyUndated) && <div className="flex flex-wrap items-end gap-2 text-xs">
      <label>{ru ? "С даты (UTC)" : "From (UTC)"}<input type="date" value={from} max={through || undefined} onChange={e => dates(e.target.value, through)}
        className="block rounded-md border border-rule bg-paper px-1 py-1" /></label>
      <label>{ru ? "По дату (UTC)" : "Through (UTC)"}<input type="date" value={through} min={from || undefined} onChange={e => dates(from, e.target.value)}
        className="block rounded-md border border-rule bg-paper px-1 py-1" /></label>
      {(undated.length > 0 || onlyUndated) && <button type="button" aria-pressed={onlyUndated}
        className="min-h-9 rounded-md border border-rule px-2 aria-pressed:border-brand aria-pressed:text-brand"
        onClick={() => { dates("", ""); setOnlyUndated(!onlyUndated); }}>
        {ru ? "Без даты" : "Undated"} · {undated.length}
      </button>}
      {(from || through || onlyUndated) && <button type="button" className="min-h-9 text-brand underline" onClick={() => dates("", "")}>{ru ? "За всё время" : "All dates"}</button>}
    </div>}
    {"error" in period && <p role="alert" className="text-xs text-warn">{ru ? "Конечная дата должна быть не раньше начальной." : "The end date must be on or after the start date."}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span role="status">{ru ? "Строк" : "Rows"} · {matches.length}</span>
      <button type="button" disabled={!matches.length} className="min-h-9 text-brand underline disabled:opacity-50" onClick={download}>
        {ru ? "Скачать переводы в CSV" : "Download transfers CSV"}</button>
    </div>
    {missing > 0 && <p className="text-xs text-ink-soft">{ru ? "Связей без сохранённых хешей" : "Connections without saved hashes"} · {missing}</p>}
    {matches.length ? <ol aria-label={ru ? "Переводы адреса" : "Address transfers"} className="max-h-80 divide-y divide-rule overflow-y-auto text-xs">
      {matches.slice(0, limit).map(({ edge, tx, direction, time }) => {
        const units = graphTxUnits(tx, edge.asset);
        const estimate = savedTransferEstimate(annotations, edge, tx);
        return <li key={JSON.stringify([edge.id, tx.txId])} className="py-2">
          <span className="font-medium">{titles[direction]} · {units !== undefined && edge.asset ? formatGraphUnits(units.toString(), edge.asset, locale) + " " + edge.asset : "—"}</span>
          <span className="block font-mono" title={edge.source.slice(2) + " → " + edge.target.slice(2)}>{shortAddr(edge.source.replace(/^a:/, ""))} → {shortAddr(edge.target.replace(/^a:/, ""))}</span>
          <span className="block text-ink-soft">{time === undefined ? (ru ? "Без даты" : "Undated") : fmtDateTime(new Date(time).toISOString(), lang) + " UTC"}</span>
          {estimate && edge.asset && <TransferUsdEstimate asset={edge.asset} ru={ru} quote={estimate.quote}
            transferAt={estimate.quote.transferAt} units={estimate.quote.units} />}
          <button type="button" className="min-h-9 break-all text-left font-mono text-brand underline"
            aria-label={(ru ? "Открыть перевод на графе " : "Open transfer on graph ") + tx.txId} onClick={() => open(edge, tx.txId)}>{tx.txId}</button>
        </li>;
      })}
    </ol> : <p className="text-xs text-ink-soft">{rows.length ? (ru ? "Совпадений нет." : "No matches.") : (ru ? "В выбранных связях нет переводов с сохранённым хешем." : "No transfers with saved hashes on the selected connections.")}</p>}
    {matches.length > limit && <button type="button" onClick={() => setLimit(limit + 20)} className="min-h-9 text-xs text-brand underline">{ru ? "Показать ещё" : "Show more"}</button>}
  </div>;
}
