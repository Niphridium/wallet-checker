import { useMemo, useState } from "react";
import { fmtDateTime, getDict, type Lang } from "@/lib/i18n";
import type { GraphEdge, graphNodeTransfers } from "@/lib/risk/graph";
import { graphTransferRowsCsv } from "@/lib/risk/graph-transactions-csv";
import { graphActivityBins, graphTxTime, graphTxUnits } from "@/lib/risk/graph-timeline";
import { emptyTransferFilter, formatGraphUnits, parseTransferFilter, transferTimeMatches } from "@/lib/risk/graph-transfer-filter";

import type { CaseAnnotation } from "@/lib/cases/annotations";
import { savedTransferEstimate } from "@/lib/cases/transfer-estimate";
import { TransferUsdEstimate } from "./TransferUsdEstimate";
import { downloadBlob } from "@/lib/browser/download";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { shortAddr } from "@/shared/short-addr";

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
    downloadBlob(new Blob([graphTransferRowsCsv(matches, annotations)], { type: "text/csv;charset=utf-8" }), `transfers-${address}.csv`);
  }
  return <div className="mt-2 min-w-0 space-y-2">
    <p className="text-xs text-ink-soft">{scoped
      ? (ru ? "Переводы между выбранными адресами из снимка." : "Transfers between the selected addresses in this snapshot.")
      : (ru ? "Переводы по видимым связям в снимке. Если транзакция затронула несколько связей, для каждой показана своя строка." : "Transfers on visible connections in the snapshot. A transaction involving several connections has a row for each one.")}</p>
    <div className="flex flex-wrap gap-2 text-xs">
      <div className="min-w-0 grow"><Field label={ru ? "Хеш или адрес контрагента" : "Hash or counterparty address"}>
        <Input type="search" value={query} onChange={event => { setQuery(event.target.value); setLimit(20); }}
          className="w-full min-w-0" /></Field></div>
      <Field label={ru ? "Направление" : "Direction"}>
        <Select value={direction}
          onChange={event => { setDirection(event.target.value); setLimit(20); }}>
          {Object.entries(titles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </Select></Field>
      {(assets.size > 1 || asset) && <Field label={ru ? "Актив" : "Asset"}>
        <Select value={asset}
          onChange={event => { setAsset(event.target.value); setLimit(20); }}>
          <option value="">{ru ? "Все активы" : "All assets"}</option>
          {[...assets].sort().map(value => <option key={value} value={value}>{value}</option>)}
        </Select></Field>}
    </div>
    {bins.length > 0 && <figure className="rounded-md border border-rule p-2">
      <figcaption className="text-xs font-medium">{ru ? "Транзакции по времени" : "Transactions over time"} · UTC</figcaption>
      <div className="mt-2 flex h-14 items-end gap-px" role="group" aria-label={ru ? "Выбрать период" : "Select period"}>
        {bins.map(bin => {
          const label = bin.from + (bin.from === bin.through ? "" : " – " + bin.through) + " · " + bin.count;
          return <Button variant="quiet" size="sm" key={bin.from} title={label} aria-label={label}
            aria-pressed={from === bin.from && through === bin.through} disabled={!bin.count}
            onClick={() => dates(bin.from, bin.through)} className="graph-histogram-bin flex-1">
            <span className="w-full rounded-t-sm bg-brand" style={{ height: bin.count ? Math.max(5, 100 * bin.count / peak) + "%" : 1, opacity: bin.count ? 1 : 0.2 }} />
          </Button>;
        })}
      </div>
      <div className="mt-1 flex justify-between text-xs text-ink-soft"><span>{bins[0].from}</span><span>{bins[bins.length - 1].through}</span></div>
    </figure>}
    {(bins.length > 0 || from || through || undated.length > 0 || onlyUndated) && <div className="flex flex-wrap items-end gap-2 text-xs">
      <Field label={ru ? "С даты (UTC)" : "From (UTC)"}><Input type="date" value={from} max={through || undefined} onChange={e => dates(e.target.value, through)} /></Field>
      <Field label={ru ? "По дату (UTC)" : "Through (UTC)"}><Input type="date" value={through} min={from || undefined} onChange={e => dates(from, e.target.value)} /></Field>
      {(undated.length > 0 || onlyUndated) && <Button size="sm" aria-pressed={onlyUndated}
        className="aria-pressed:border-ink aria-pressed:text-ink"
        onClick={() => { dates("", ""); setOnlyUndated(!onlyUndated); }}>
        {ru ? "Без даты" : "Undated"} · {undated.length}
      </Button>}
      {(from || through || onlyUndated) && <Button variant="quiet" size="sm" onClick={() => dates("", "")}>{ru ? "За всё время" : "All dates"}</Button>}
    </div>}
    {"error" in period && <p role="alert" className="text-xs text-warn-text">{ru ? "Конечная дата должна быть не раньше начальной." : "The end date must be on or after the start date."}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span role="status">{ru ? "Строк" : "Rows"} · {matches.length}</span>
      <Button variant="quiet" size="sm" disabled={!matches.length} onClick={download}>
        {ru ? "Скачать переводы в CSV" : "Download transfers CSV"}</Button>
    </div>
    {missing > 0 && <p className="text-xs text-ink-soft">{ru ? "Связей без сохранённых хешей" : "Connections without saved hashes"} · {missing}</p>}
    {matches.length ? <ol aria-label={ru ? "Переводы адреса" : "Address transfers"} className="max-h-80 divide-y divide-rule overflow-y-auto overscroll-contain text-xs tabular-nums">
      {matches.slice(0, limit).map(({ edge, tx, direction, time }) => {
        const units = graphTxUnits(tx, edge.asset);
        const estimate = savedTransferEstimate(annotations, edge, tx);
        return <li key={JSON.stringify([edge.id, tx.txId])} className="py-2">
          <span className="font-medium">{titles[direction]} · {units !== undefined && edge.asset ? formatGraphUnits(units.toString(), edge.asset, locale) + " " + edge.asset : "—"}</span>
          <span translate="no" className="block font-mono" title={edge.source.slice(2) + " → " + edge.target.slice(2)}>{shortAddr(edge.source.replace(/^a:/, ""))} → {shortAddr(edge.target.replace(/^a:/, ""))}</span>
          <span className="block text-ink-soft">{time === undefined ? (ru ? "Без даты" : "Undated") : fmtDateTime(new Date(time).toISOString(), lang) + " UTC"}</span>
          {estimate && edge.asset && <TransferUsdEstimate asset={edge.asset} ru={ru} quote={estimate.quote}
            transferAt={estimate.quote.transferAt} units={estimate.quote.units} />}
          <Button variant="quiet" size="sm" className="max-w-full"
            aria-label={(ru ? "Открыть перевод на графе " : "Open transfer on graph ") + tx.txId} onClick={() => open(edge, tx.txId)}>
            <span translate="no" className="min-w-0 break-all text-left font-mono">{tx.txId}</span></Button>
        </li>;
      })}
    </ol> : <p className="text-xs text-ink-soft">{rows.length ? (ru ? "Совпадений нет." : "No matches.") : (ru ? "В выбранных связях нет переводов с сохранённым хешем." : "No transfers with saved hashes on the selected connections.")}</p>}
    {matches.length > limit && <Button variant="quiet" size="sm" onClick={() => setLimit(limit + 20)}>{ru ? "Показать ещё" : "Show more"}</Button>}
  </div>;
}
