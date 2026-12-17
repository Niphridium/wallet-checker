import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { getDict, type Lang } from "@/lib/i18n";
import { shortAddr, type GraphEdge, type GraphTransaction } from "@/lib/risk/graph";
import { formatGraphUnits, graphTxUnits, type TransferFilter } from "@/lib/risk/graph-transfer-filter";
import { Button } from "@/components/ui/Button";

const PAGE_SIZE = 50;
const DAY = 86_400_000;
/** At most this many bars: a longer history groups several days into one bar. */
const BARS = 60;

export type ConnectionTableHandle = { showAll: () => void; showConnection: (id: string, txId?: string) => void };
type Row = { key: string; edge: GraphEdge; tx: GraphTransaction };

/**
 * The bottom panel «Переводы» of the desk (05-app.md, г): bars of the transfers per day over the table of transfers, newest
 * first. A row selects its arrow on the canvas; the inspector of the connection then lists the transfers of the pair.
 */
export function GraphConnectionTable({ ref, lang, visible, matching, names, filter, current, onLocate, className = "" }: {
  ref?: Ref<ConnectionTableHandle>;
  className?: string;
  lang: Lang;
  /** Connections on the canvas and all connections the filters let through. */
  visible: GraphEdge[];
  matching: GraphEdge[];
  /** Node names as the canvas shows them. */
  names: ReadonlyMap<string, string>;
  filter?: TransferFilter;
  /** The selected connection (and transfer) on the canvas. */
  current?: { id: string; txId?: string };
  onLocate?: (edge: GraphEdge, txId: string) => void;
}) {
  const ru = lang === "ru";
  const locale = getDict(lang).locale;
  const [all, setAll] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [requested, setRequested] = useState<string>();
  const found = useRef<HTMLButtonElement>(null);
  const rows = useMemo(() => (all ? matching : visible).flatMap(edge => (edge.transactions ?? []).map(tx => ({ key: `${edge.id}|${tx.txId}`, edge, tx })))
    .sort((a, b) => (b.tx.timestamp ?? -Infinity) - (a.tx.timestamp ?? -Infinity) || a.key.localeCompare(b.key)), [all, matching, visible]);
  useImperativeHandle(ref, () => ({
    showAll() { setAll(true); setLimit(PAGE_SIZE); },
    showConnection(id, txId) {
      const index = rows.findIndex(row => row.edge.id === id && (!txId || row.tx.txId === txId));
      if (index < 0) return;
      setLimit(count => Math.max(count, PAGE_SIZE * (1 + Math.floor(index / PAGE_SIZE))));
      setRequested(rows[index].key);
    },
  }), [rows]);
  useEffect(() => {
    if (!requested) return;
    found.current?.focus({ preventScroll: true });
    found.current?.scrollIntoView({ block: "nearest" });
  }, [requested]);
  const bars = useMemo(() => dayBars(rows), [rows]);
  const peak = Math.max(1, ...bars.map(bar => bar.count));
  const inRange = (from: number, until: number) => (filter?.from === undefined || until > filter.from) && (filter?.until === undefined || from < filter.until);
  const day = (ms: number) => new Date(ms).toLocaleDateString(locale, { day: "2-digit", month: "2-digit", timeZone: "UTC" });
  const amount = ({ edge, tx }: Row) => {
    const units = graphTxUnits(tx, edge.asset);
    return (units !== undefined && edge.asset ? formatGraphUnits(units.toString(), edge.asset, locale) : tx.amount.toLocaleString(locale)) + " " + (edge.asset ?? "");
  };
  const name = (id: string) => names.get(id) ?? shortAddr(id.replace(/^a:/, ""));
  const busiest = bars.reduce<(typeof bars)[number] | undefined>((top, bar) => !top || bar.count > top.count ? bar : top, undefined);
  return <div className={`flex min-w-0 flex-col gap-3 lg:flex-row ${className}`}>
    {bars.length > 1 && <div className="lg:w-60 lg:shrink-0">
      <p className="sr-only">{ru ? `Переводы по дням: ${day(bars[0].from)} – ${day(bars.at(-1)!.from)}` : `Transfers per day: ${day(bars[0].from)} – ${day(bars.at(-1)!.from)}`}
        {busiest && ` · ${ru ? "больше всего" : "most"} ${day(busiest.from)} (${busiest.count})`}</p>
      <div aria-hidden className="flex h-16 items-end gap-0.5">
        {bars.map(bar => <span key={bar.from} title={`${day(bar.from)} · ${bar.count}`} style={{ height: `${Math.max(8, bar.count / peak * 100)}%` }}
          className={`min-w-0 flex-1 rounded-t-sm ${bar.count === 0 ? "bg-surface-2" : inRange(bar.from, bar.until) ? "bg-ink" : "bg-control"}`} />)}
      </div>
      <div aria-hidden className="mt-0.5 flex justify-between font-mono text-xs text-ink-soft"><span>{day(bars[0].from)}</span><span>{day(bars.at(-1)!.from)}</span></div>
    </div>}
    <div className="min-h-0 min-w-0 flex-1 space-y-2 overflow-y-auto">
    <div role="group" aria-label={ru ? "Какие переводы показать" : "Which transfers to show"} className="flex flex-wrap gap-1.5">
      {([false, true] as const).map(option => <Button key={String(option)} size="sm" aria-pressed={all === option}
        className="aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-paper" onClick={() => { setAll(option); setLimit(PAGE_SIZE); }}>
        {option ? (ru ? "Все по фильтрам" : "All matching filters") : (ru ? "На графе" : "On canvas")} · {(option ? matching : visible).length}
      </Button>)}
    </div>
    {rows.length ? <table aria-label={ru ? "Переводы" : "Transfers"} className="w-full text-left text-sm">
      <thead className="type-caption text-ink-soft"><tr>
        <th scope="col" className="py-1 pr-2 font-semibold">{ru ? "Время, UTC" : "Time, UTC"}</th>
        <th scope="col" className={`py-1 pr-2 font-semibold ${onLocate ? "pl-2" : ""}`}>{ru ? "Откуда → куда" : "From → to"}</th>
        <th scope="col" className="py-1 pr-2 text-right font-semibold max-sm:sr-only">{ru ? "Сумма" : "Amount"}</th>
        <th scope="col" className="py-1 font-semibold max-sm:sr-only">{ru ? "Хеш" : "Hash"}</th>
      </tr></thead>
      <tbody>{rows.slice(0, limit).map(row => {
        const selected = current?.id === row.edge.id && (!current.txId || current.txId === row.tx.txId);
        const route = `${name(row.edge.source)} → ${name(row.edge.target)}`;
        return <tr key={row.key} className={`border-t border-rule align-middle ${selected ? "bg-surface-2" : ""}`}>
          <td className="py-0.5 pr-2 font-mono text-xs whitespace-nowrap tabular-nums text-ink-soft">{row.tx.timestamp === undefined ? (ru ? "без даты" : "undated")
            : new Date(row.tx.timestamp).toLocaleString(locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).replace(",", "")}</td>
          <td className="w-full max-w-0 py-0.5 pr-2">
            {onLocate ? <Button ref={requested === row.key ? found : undefined} variant="quiet" size="sm" aria-current={selected || undefined}
              aria-label={`${ru ? "Показать на графе" : "Show on graph"}: ${route} · ${amount(row)}`} onClick={() => onLocate(row.edge, row.tx.txId)}
              className="max-w-full justify-start px-2 font-semibold">
              {/* A phone shows the amount under the route instead of its own column. */}
              <span className="flex min-w-0 flex-col items-start"><span className="max-w-full truncate">{route}</span>
                <span className="text-xs font-normal text-ink-soft tabular-nums sm:hidden">{amount(row)}</span></span></Button>
              : <span className="font-semibold">{route}<span className="block text-xs font-normal text-ink-soft tabular-nums sm:hidden">{amount(row)}</span></span>}
          </td>
          <td className="py-0.5 pr-2 text-right whitespace-nowrap tabular-nums max-sm:hidden">{amount(row)}</td>
          <td translate="no" className="py-0.5 font-mono text-xs whitespace-nowrap text-ink-soft max-sm:sr-only">{row.tx.txId.slice(0, 6)}…{row.tx.txId.slice(-4)}</td>
        </tr>;
      })}</tbody>
    </table> : <p className="text-sm text-ink-soft">{matching.length
      ? (ru ? "Все подходящие связи скрыты на графе." : "All matching connections are hidden on the canvas.")
      : (ru ? "В текущем виде нет переводов." : "No transfers in this view.")}</p>}
    {rows.length > limit && <Button variant="quiet" size="sm" onClick={() => setLimit(count => count + PAGE_SIZE)}>
      {ru ? "Показать ещё" : "Show more"} · {Math.min(PAGE_SIZE, rows.length - limit)}</Button>}
    </div>
  </div>;
}

/** Transfers per UTC day from the first dated one to the last; a long history groups days so that there are at most BARS bars. */
function dayBars(rows: Row[]) {
  const times = rows.flatMap(row => row.tx.timestamp === undefined ? [] : [row.tx.timestamp]);
  if (!times.length) return [];
  const first = Math.floor(Math.min(...times) / DAY) * DAY;
  const days = Math.floor(Math.max(...times) / DAY) - first / DAY + 1;
  const step = Math.ceil(days / BARS) * DAY;
  const bars = Array.from({ length: Math.ceil(days * DAY / step) }, (_, index) => ({ from: first + index * step, until: first + (index + 1) * step, count: 0 }));
  for (const time of times) bars[Math.floor((time - first) / step)].count++;
  return bars;
}
